import { useEffect, useRef, useState } from 'react';
import {
  AmbientLight,
  BufferGeometry,
  Clock,
  Color,
  CylinderGeometry,
  DirectionalLight,
  Float32BufferAttribute,
  Group,
  LatheGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  Points,
  Raycaster,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { CityStop } from '../types/city';
import { LAND_DOTS } from '../lib/landDots';

interface GlobeProps {
  /** Full, stable city list — pins are built once from this. */
  cities: CityStop[];
  /** ids currently shown (country filter); toggles pin visibility without rebuilding the scene. */
  visibleIds: Set<string>;
  selectedCityId: string | null;
  onSelectCity: (city: CityStop) => void;
}

const RADIUS = 2;
const LABEL_OFFSET_PX = 20;

// Globe colours live in index.css as --globe-* custom properties (with a
// prefers-color-scheme: dark override), so the sphere follows the page theme
// instead of staying a light ball on a dark page.
interface GlobeColors {
  sphere: Color;
  dot: Color;
  grid: Color;
  marker: Color;
  halo: Color;
}

function readGlobeColors(): GlobeColors {
  const css = getComputedStyle(document.documentElement);
  const get = (name: string, fallback: string) => new Color(css.getPropertyValue(name).trim() || fallback);
  return {
    sphere: get('--globe-sphere', '#f3e9d1'),
    dot: get('--globe-dot', '#ab8b56'),
    grid: get('--globe-grid', '#6b4a2b'),
    marker: get('--color-accent', '#a8453a'),
    halo: get('--color-halo', '#c9995a'),
  };
}

function cafeCountLabel(city: CityStop): string {
  return `${city.cafes.length} cafe${city.cafes.length === 1 ? '' : 's'}`;
}
const INTRO_DURATION = 2.6;
const CLUSTER_RADIUS_PX = 32;
const FLY_DURATION = 0.55;

interface Pin {
  id: string;
  mesh: Mesh;
  halo: Mesh;
  stem: Mesh;
}

function toVector(lat: number, lon: number, r: number): Vector3 {
  const phi = (90 - lat) * (Math.PI / 180);
  const theta = (lon + 180) * (Math.PI / 180);
  return new Vector3(
    -r * Math.sin(phi) * Math.cos(theta),
    r * Math.cos(phi),
    r * Math.sin(phi) * Math.sin(theta),
  );
}

function easeInOutCubic(x: number): number {
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

function teardropGeometry(): LatheGeometry {
  const points: Vector2[] = [];
  for (let i = 0; i <= 12; i++) {
    const t = i / 12;
    const r = 0.06 * Math.sin(t * Math.PI);
    points.push(new Vector2(r, 0.12 * (1 - t)));
  }
  return new LatheGeometry(points, 16);
}

// Land is drawn as a dense field of small circular points (a flat lat/lon
// array baked from real world-atlas land polygons — see src/lib/landDots.ts)
// rather than a textured mesh: at this density they read as filled
// continents without needing any geometry/texture generation at runtime.
function landDotsGeometry(): BufferGeometry {
  const positions: number[] = [];
  for (let i = 0; i < LAND_DOTS.length; i += 2) {
    const v = toVector(LAND_DOTS[i], LAND_DOTS[i + 1], RADIUS * 1.03);
    positions.push(v.x, v.y, v.z);
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
  return geo;
}

const DOT_VERTEX_SHADER = `
  uniform float pixelRatio;
  uniform float baseSize;
  void main() {
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = baseSize * pixelRatio * (6.0 / -mvPosition.z);
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const DOT_FRAGMENT_SHADER = `
  uniform vec3 color;
  void main() {
    vec2 c = gl_PointCoord - vec2(0.5);
    float d = length(c);
    if (d > 0.5) discard;
    gl_FragColor = vec4(color, smoothstep(0.5, 0.0, d) * 0.9);
  }
`;

export default function Globe({ cities, visibleIds, selectedCityId, onSelectCity }: GlobeProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const selectedIdRef = useRef(selectedCityId);
  const visibleIdsRef = useRef(visibleIds);
  const onSelectRef = useRef(onSelectCity);
  const sceneRef = useRef<{
    camera: PerspectiveCamera;
    controls: OrbitControls;
    pins: Pin[];
    flyTo: (dir: Vector3, distance?: number) => void;
  } | null>(null);
  const [ready, setReady] = useState(false);

  selectedIdRef.current = selectedCityId;
  visibleIdsRef.current = visibleIds;
  onSelectRef.current = onSelectCity;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const colors = readGlobeColors();

    const scene = new Scene();
    // Near/far are tight around the scene's actual range (camera distance is
    // ~3.6-13, see comfortableDistance below) rather than generic defaults —
    // a 0.1-100 range wastes most depth-buffer precision outside the range
    // that's ever used, which was causing the land dots (just 3% of RADIUS
    // above the sphere surface) to z-fight with the sphere near screen center.
    const camera = new PerspectiveCamera(45, container.clientWidth / container.clientHeight, 1, 20);
    // PerspectiveCamera fixes the *vertical* FOV, so on a narrow portrait
    // viewport the horizontal extent shrinks and the globe overflows the
    // sides. Back the camera up so the globe fits the tighter of the two
    // dimensions; on landscape/square viewports this reduces to the
    // original fixed distance (~6.4) unchanged.
    const fovRad = (camera.fov * Math.PI) / 180;
    const comfortableDistance = (aspect: number) =>
      (RADIUS * 1.325) / (Math.tan(fovRad / 2) * Math.min(1, aspect));
    camera.position.set(0, 0, comfortableDistance(container.clientWidth / container.clientHeight));

    const renderer = new WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.domElement.style.cursor = 'grab';
    container.appendChild(renderer.domElement);

    scene.add(new AmbientLight(0xf8ead8, 0.7));
    const key = new DirectionalLight(0xfde8d0, 1.3);
    key.position.set(5, 4, 6);
    scene.add(key);
    const fill = new DirectionalLight(0xe8d5bf, 0.4);
    fill.position.set(-5, -3, -4);
    scene.add(fill);

    const globeGroup = new Group();
    scene.add(globeGroup);

    const sphereMat = new MeshStandardMaterial({ color: colors.sphere, roughness: 0.7, metalness: 0.05 });
    globeGroup.add(new Mesh(new SphereGeometry(RADIUS, 64, 64), sphereMat));

    // Faint graticule, like lines of latitude/longitude on a paper atlas.
    const gridMat = new MeshBasicMaterial({ color: colors.grid, wireframe: true, transparent: true, opacity: 0.1 });
    globeGroup.add(new Mesh(new SphereGeometry(RADIUS * 1.006, 24, 16), gridMat));

    const dotMaterial = new ShaderMaterial({
      uniforms: {
        pixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
        baseSize: { value: 6 },
        color: { value: colors.dot.clone() },
      },
      vertexShader: DOT_VERTEX_SHADER,
      fragmentShader: DOT_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
    });
    globeGroup.add(new Points(landDotsGeometry(), dotMaterial));

    const haloGeo = new SphereGeometry(0.12, 16, 8);
    const haloMat = new MeshBasicMaterial({
      color: colors.halo,
      transparent: true,
      opacity: 0.3,
      depthWrite: false,
    });
    const pinGeo = teardropGeometry();
    const pinMat = new MeshStandardMaterial({
      color: colors.marker,
      emissive: colors.marker,
      emissiveIntensity: 0.4,
      roughness: 0.35,
    });
    const stemGeo = new CylinderGeometry(0.006, 0.006, RADIUS * 0.03, 6);
    const stemMat = new MeshBasicMaterial({ color: colors.grid, transparent: true, opacity: 0.4 });

    const pins: Pin[] = [];

    for (const city of cities) {
      const pos = toVector(city.latitude, city.longitude, RADIUS * 1.03);
      const dir = pos.clone().normalize();

      const mesh = new Mesh(pinGeo, pinMat.clone());
      mesh.position.copy(pos);
      mesh.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), dir);
      mesh.userData.cityId = city.id;
      globeGroup.add(mesh);

      const halo = new Mesh(haloGeo, haloMat.clone());
      halo.position.copy(pos);
      globeGroup.add(halo);

      const stem = new Mesh(stemGeo, stemMat);
      const stemPos = toVector(city.latitude, city.longitude, RADIUS * 1.015);
      stem.position.copy(stemPos);
      stem.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), dir);
      globeGroup.add(stem);

      pins.push({ id: city.id, mesh, halo, stem });
    }

    const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const onThemeChange = () => {
      const next = readGlobeColors();
      sphereMat.color.copy(next.sphere);
      gridMat.color.copy(next.grid);
      stemMat.color.copy(next.grid);
      (dotMaterial.uniforms.color.value as Color).copy(next.dot);
      for (const pin of pins) {
        const m = pin.mesh.material as MeshStandardMaterial;
        m.color.copy(next.marker);
        m.emissive.copy(next.marker);
        (pin.halo.material as MeshBasicMaterial).color.copy(next.halo);
      }
    };
    darkQuery.addEventListener('change', onThemeChange);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.autoRotate = !reducedMotion;
    controls.autoRotateSpeed = 0.6;
    controls.enablePan = false;
    // Land dots have a fixed size in world units, so on a small canvas (a
    // phone with the half-height panel open) they would merge into blobs.
    const setDotScale = (height: number) => {
      dotMaterial.uniforms.baseSize.value = 6 * Math.min(1, Math.max(0.45, height / 400));
    };
    setDotScale(container.clientHeight);
    const setZoomRange = (aspect: number) => {
      const base = comfortableDistance(aspect);
      controls.minDistance = base * 0.5625;
      controls.maxDistance = base * 1.40625;
    };
    setZoomRange(container.clientWidth / container.clientHeight);

    // Eased camera moves: a selected city, a narrowed filter, or a cluster
    // badge all move the camera through this instead of snapping it, so the
    // globe reads as one continuous, deliberate motion. autoRotate is
    // suspended for the duration so the two don't fight over the position.
    let flight: { from: Vector3; to: Vector3; start: number; duration: number } | null = null;
    const flyTo = (dir: Vector3, distance?: number) => {
      const dist = distance ?? camera.position.length();
      const to = dir.clone().normalize().multiplyScalar(dist);
      if (reducedMotion) {
        camera.position.copy(to);
        controls.update();
        return;
      }
      flight = { from: camera.position.clone(), to, start: clock.getElapsedTime(), duration: FLY_DURATION };
    };

    const raycaster = new Raycaster();
    const pointer = new Vector2();
    let downPos: { x: number; y: number } | null = null;
    let hoveredId: string | null = null;
    // autoRotate pauses the moment the pointer touches the canvas (otherwise
    // a pin keeps drifting out from under the cursor while you're aiming a
    // click) and only resumes once it's been idle for a bit, so the globe
    // still reads as alive when no one's actively trying to click it. It
    // also stays paused for as long as a city is selected — otherwise it'd
    // resume and drift away from the pin while you're just reading its panel.
    let lastPointerActivity = -Infinity;
    const IDLE_RESUME_SECONDS = 1.2;

    function pickPin(evt: PointerEvent) {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((evt.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((evt.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const targets = pins.filter((p) => visibleIdsRef.current.has(p.id) && p.mesh.visible).map((p) => p.mesh);
      const hits = raycaster.intersectObjects(targets);
      if (hits.length === 0) return undefined;
      return pins.find((p) => p.mesh === hits[0].object);
    }

    const onPointerDown = (evt: PointerEvent) => {
      downPos = { x: evt.clientX, y: evt.clientY };
      renderer.domElement.style.cursor = 'grabbing';
      lastPointerActivity = clock.getElapsedTime();
      closeClusterMenu();
    };
    const onPointerMove = (evt: PointerEvent) => {
      lastPointerActivity = clock.getElapsedTime();
      if (downPos) return;
      const hit = pickPin(evt);
      hoveredId = hit?.id ?? null;
      renderer.domElement.style.cursor = hoveredId ? 'pointer' : 'grab';
    };
    const onPointerLeave = () => {
      hoveredId = null;
    };
    const onPointerUp = (evt: PointerEvent) => {
      lastPointerActivity = clock.getElapsedTime();
      if (!downPos) return;
      const moved = Math.hypot(evt.clientX - downPos.x, evt.clientY - downPos.y);
      downPos = null;
      renderer.domElement.style.cursor = hoveredId ? 'pointer' : 'grab';
      if (moved > 4) return;

      const hit = pickPin(evt);
      const city = hit && cities.find((c) => c.id === hit.id);
      if (city) onSelectRef.current(city);
    };
    // Keyboard: arrow keys orbit the camera, +/- zoom, all eased through flyTo.
    const KEY_ROTATE = Math.PI / 12;
    const onKeyDown = (evt: KeyboardEvent) => {
      const pos = camera.position.clone();
      const dist = pos.length();
      let next: Vector3 | null = null;
      let nextDist = dist;
      if (evt.key === 'ArrowLeft' || evt.key === 'ArrowRight') {
        const angle = evt.key === 'ArrowLeft' ? -KEY_ROTATE : KEY_ROTATE;
        next = pos.applyAxisAngle(new Vector3(0, 1, 0), angle);
      } else if (evt.key === 'ArrowUp' || evt.key === 'ArrowDown') {
        const axis = new Vector3().crossVectors(new Vector3(0, 1, 0), pos).normalize();
        const turned = pos.clone().applyAxisAngle(axis, evt.key === 'ArrowUp' ? KEY_ROTATE : -KEY_ROTATE);
        // Stop short of the poles, where OrbitControls would flip.
        next = Math.abs(turned.clone().normalize().y) < 0.95 ? turned : pos;
      } else if (evt.key === '+' || evt.key === '=') {
        nextDist = Math.max(controls.minDistance, dist * 0.8);
      } else if (evt.key === '-' || evt.key === '_') {
        nextDist = Math.min(controls.maxDistance, dist * 1.25);
      } else {
        return;
      }
      evt.preventDefault();
      lastPointerActivity = clock.getElapsedTime();
      closeClusterMenu();
      flyTo(next ?? pos, nextDist);
    };
    container.addEventListener('keydown', onKeyDown);

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerleave', onPointerLeave);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    // Cluster badges: a small pool of real <button> elements laid over the
    // canvas, repositioned each frame. Tightly-grouped pins (e.g. the US
    // west coast) collapse into one badge showing a count; clicking it flies
    // the camera in until the group is loose enough to split back apart.
    // Each badge has a 44px invisible hit area around a smaller visible dot,
    // matching the minimum recommended touch target size.
    //
    // Some real-world pairs (e.g. Nairobi/Naivasha) are close enough that
    // they're still within CLUSTER_RADIUS_PX of each other even at
    // controls.minDistance, so no amount of zooming ever splits them. When a
    // click would not actually move the camera any closer, show a small
    // direct-selection menu listing the clustered cities instead of a no-op
    // zoom that leaves the user stuck.
    const overlay = overlayRef.current;
    const badgePool: { button: HTMLButtonElement; dot: HTMLSpanElement }[] = [];

    const clusterMenu = document.createElement('div');
    clusterMenu.className = 'cluster-menu';
    overlay?.appendChild(clusterMenu);

    function closeClusterMenu() {
      clusterMenu.style.display = 'none';
      clusterMenu.replaceChildren();
    }

    function openClusterMenu(ids: string[], x: number, y: number) {
      clusterMenu.replaceChildren();
      for (const id of ids) {
        const city = cities.find((c) => c.id === id);
        if (!city) continue;
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'cluster-menu-item';
        item.textContent = `${city.city}, ${city.country}`;
        item.addEventListener('click', (e) => {
          e.stopPropagation();
          closeClusterMenu();
          onSelectRef.current(city);
        });
        clusterMenu.appendChild(item);
      }
      clusterMenu.style.left = `${x}px`;
      clusterMenu.style.top = `${y}px`;
      clusterMenu.style.display = 'flex';
    }

    // City name tags for the hovered pin and the selected pin, so a pin says
    // what it is before you commit to clicking it. aria-hidden: the search
    // box and the detail panel already give screen readers the same names.
    function makeLabel(extraClass: string) {
      const el = document.createElement('div');
      el.className = `pin-label ${extraClass}`;
      el.setAttribute('aria-hidden', 'true');
      overlay?.appendChild(el);
      return el;
    }
    const hoverLabel = makeLabel('');
    const selectedLabel = makeLabel('is-selected');

    function placeLabel(el: HTMLDivElement, id: string | null, screen: Map<string, { x: number; y: number }>) {
      const pos = id ? screen.get(id) : undefined;
      const city = id ? cities.find((c) => c.id === id) : undefined;
      if (!pos || !city) {
        el.style.display = 'none';
        return;
      }
      const text = `${city.city} · ${cafeCountLabel(city)}`;
      if (el.textContent !== text) el.textContent = text;
      el.style.display = 'block';
      el.style.left = `${pos.x}px`;
      el.style.top = `${pos.y - LABEL_OFFSET_PX}px`;
    }

    function getBadge(i: number) {
      let entry = badgePool[i];
      if (!entry) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'cluster-badge';
        button.style.display = 'none';
        button.setAttribute('aria-hidden', 'true');
        button.tabIndex = -1;
        const dot = document.createElement('span');
        dot.className = 'cluster-badge-dot';
        button.appendChild(dot);
        button.addEventListener('click', () => {
          const dir = (button as unknown as { _dir?: Vector3 })._dir;
          const ids = (button as unknown as { _ids?: string[] })._ids;
          if (!dir) return;
          const currentDist = camera.position.length();
          const nextDist = Math.max(controls.minDistance, currentDist * 0.55);
          const stuck = nextDist >= currentDist - 0.001;
          if (stuck && ids && ids.length > 1) {
            closeClusterMenu();
            openClusterMenu(ids, parseFloat(button.style.left), parseFloat(button.style.top));
            return;
          }
          closeClusterMenu();
          flyTo(dir, nextDist);
        });
        overlay?.appendChild(button);
        entry = { button, dot };
        badgePool[i] = entry;
      }
      return entry;
    }

    let raf = 0;
    const clock = new Clock();
    const animate = () => {
      raf = requestAnimationFrame(animate);
      const t = clock.getElapsedTime();
      const selectedId = selectedIdRef.current;
      const visible = visibleIdsRef.current;

      if (flight) {
        const elapsed = (t - flight.start) / flight.duration;
        if (elapsed >= 1) {
          camera.position.copy(flight.to);
          flight = null;
        } else {
          camera.position.lerpVectors(flight.from, flight.to, easeInOutCubic(elapsed));
        }
      }

      const clusteredHidden = new Set<string>();
      if (overlay) {
        const w = container.clientWidth;
        const h = container.clientHeight;
        const camDist = camera.position.length();
        const camDir = camera.position.clone().normalize();
        const horizon = RADIUS / camDist + 0.03;

        const candidates: { id: string; x: number; y: number; dir: Vector3 }[] = [];
        for (const pin of pins) {
          if (!visible.has(pin.id)) continue;
          const dir = pin.mesh.position.clone().normalize();
          if (dir.dot(camDir) < horizon) continue;
          const proj = pin.mesh.position.clone().project(camera);
          if (proj.z > 1) continue;
          candidates.push({ id: pin.id, x: (proj.x * 0.5 + 0.5) * w, y: (1 - (proj.y * 0.5 + 0.5)) * h, dir });
        }

        // The selected city never joins a cluster: it stays a visible pin with
        // its label, so the globe always shows what the panel is about.
        const used = new Set<string>(selectedId ? [selectedId] : []);
        const groups: (typeof candidates)[] = [];
        for (const c of candidates) {
          if (used.has(c.id)) continue;
          const group = [c];
          used.add(c.id);
          for (const other of candidates) {
            if (used.has(other.id)) continue;
            if (Math.hypot(other.x - c.x, other.y - c.y) < CLUSTER_RADIUS_PX) {
              group.push(other);
              used.add(other.id);
            }
          }
          groups.push(group);
        }

        let badgeIndex = 0;
        for (const group of groups) {
          if (group.length < 2) continue;
          for (const m of group) clusteredHidden.add(m.id);
          const cx = group.reduce((s, m) => s + m.x, 0) / group.length;
          const cy = group.reduce((s, m) => s + m.y, 0) / group.length;
          const avgDir = new Vector3();
          for (const m of group) avgDir.add(m.dir);
          avgDir.normalize();

          const { button, dot } = getBadge(badgeIndex++);
          dot.textContent = String(group.length);
          button.style.display = 'flex';
          button.style.left = `${cx}px`;
          button.style.top = `${cy}px`;
          (button as unknown as { _dir: Vector3; _ids: string[] })._dir = avgDir;
          (button as unknown as { _ids: string[] })._ids = group.map((m) => m.id);
        }
        for (let i = badgeIndex; i < badgePool.length; i++) badgePool[i].button.style.display = 'none';

        const screen = new Map<string, { x: number; y: number }>();
        for (const c of candidates) if (!clusteredHidden.has(c.id)) screen.set(c.id, c);
        placeLabel(selectedLabel, selectedId, screen);
        placeLabel(hoverLabel, hoveredId !== selectedId ? hoveredId : null, screen);
      }

      for (const pin of pins) {
        const shown = visible.has(pin.id) && !clusteredHidden.has(pin.id);
        pin.mesh.visible = shown;
        pin.halo.visible = shown;
        pin.stem.visible = shown;
        if (!shown) continue;

        if (pin.id === selectedId) {
          const pulse = reducedMotion ? 1.2 : 1 + Math.sin(t * 4) * 0.25;
          pin.mesh.scale.setScalar(pulse);
          pin.halo.scale.setScalar(reducedMotion ? 1.5 : 1.3 + Math.sin(t * 4) * 0.4);
          (pin.halo.material as MeshBasicMaterial).opacity = reducedMotion ? 0.4 : 0.35 + Math.sin(t * 4) * 0.15;
        } else if (pin.id === hoveredId) {
          pin.mesh.scale.setScalar(1.18);
          pin.halo.scale.setScalar(1.15);
          (pin.halo.material as MeshBasicMaterial).opacity = 0.28;
        } else {
          const introFactor = reducedMotion ? 0 : Math.max(0, (INTRO_DURATION - t) / INTRO_DURATION);
          const wobble = introFactor > 0 ? Math.sin(t * 3.2) : 0;
          pin.mesh.scale.setScalar(1 + wobble * 0.14 * introFactor);
          pin.halo.scale.setScalar(1 + wobble * 0.12 * introFactor);
          (pin.halo.material as MeshBasicMaterial).opacity = 0.18 + wobble * 0.08 * introFactor;
        }
      }

      const idle = t - lastPointerActivity > IDLE_RESUME_SECONDS;
      controls.autoRotate = !reducedMotion && !flight && idle && !selectedId;
      controls.update();
      renderer.render(scene, camera);
    };
    animate();
    requestAnimationFrame(() => setReady(true));

    const onResize = () => {
      const w = container.clientWidth;
      const h = container.clientHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      setZoomRange(w / h);
      setDotScale(h);
      camera.position.clampLength(controls.minDistance, controls.maxDistance);
    };
    const ro = new ResizeObserver(onResize);
    ro.observe(container);

    sceneRef.current = { camera, controls, pins, flyTo };

    return () => {
      sceneRef.current = null;
      cancelAnimationFrame(raf);
      ro.disconnect();
      container.removeEventListener('keydown', onKeyDown);
      darkQuery.removeEventListener('change', onThemeChange);
      overlay?.replaceChildren();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('pointerleave', onPointerLeave);
      controls.dispose();
      renderer.dispose();
      scene.traverse((obj) => {
        if (obj instanceof Mesh || obj instanceof Points) {
          obj.geometry.dispose();
          const mat = obj.material;
          if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
          else mat.dispose();
        }
      });
      if (renderer.domElement.parentNode === container) container.removeChild(renderer.domElement);
    };
    // Scene is built once from the stable `cities` list; visibleIds/selectedCityId/onSelectCity
    // are read from refs each frame so the effect doesn't need to depend on them.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cities]);

  // Keep the camera pointed at whatever the app wants shown: a selected city
  // (from a pin click, search result, or a `?city=` deep link) takes
  // priority — flying to it only when it isn't already comfortably in view,
  // so a click near the center of the visible hemisphere doesn't cause a
  // jump. With nothing selected, narrowing the country filter reorients
  // toward the centroid of the pins still shown, so a single remote pin
  // never ends up hidden on the far side of the globe.
  useEffect(() => {
    const s = sceneRef.current;
    if (!s) return;

    if (selectedCityId) {
      const pin = s.pins.find((p) => p.id === selectedCityId);
      if (pin) {
        const dir = pin.mesh.position.clone().normalize();
        const camDir = s.camera.position.clone().normalize();
        if (camDir.dot(dir) < 0.6) s.flyTo(dir);
      }
      return;
    }

    if (visibleIds.size === 0 || visibleIds.size === s.pins.length) return;
    const sum = new Vector3();
    for (const pin of s.pins) {
      if (visibleIds.has(pin.id)) sum.add(pin.mesh.position.clone().normalize());
    }
    if (sum.lengthSq() === 0) return;
    s.flyTo(sum);
  }, [selectedCityId, visibleIds]);

  return (
    <div className="relative h-full w-full">
      <div
        ref={containerRef}
        className={`h-full w-full touch-none transition-opacity duration-700 ${ready ? 'opacity-100' : 'opacity-0'}`}
        tabIndex={0}
        role="application"
        aria-roledescription="globe"
        aria-label="3D globe of cities visited for coffee. Arrow keys rotate it, plus and minus zoom. Use the search box to open a city."
      />
      <div ref={overlayRef} className="pointer-events-none absolute inset-0 z-10" />
    </div>
  );
}

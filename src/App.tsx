import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import rawCities from './data/espresso-data.json';
import type { CityStop } from './types/city';
import GlobeHeader from './components/GlobeHeader';
import CountryFilter from './components/CountryFilter';
import CityFinder from './components/CityFinder';
import DetailPanel from './components/DetailPanel';
import { GlobeBoundary, GlobeLoading, GlobeUnavailable } from './components/GlobeFallback';
import { supportsWebGL } from './lib/webgl';

const Globe = lazy(() => import('./components/Globe'));

const cities = rawCities as CityStop[];
const totalCafes = cities.reduce((sum, c) => sum + c.cafes.length, 0);
const countries = Array.from(new Set(cities.map((c) => c.country))).sort();
const hasWebGL = supportsWebGL();
const fiveStarCafes = cities.reduce((sum, c) => sum + c.cafes.filter((cafe) => cafe.rating === 5).length, 0);

function cityIdFromUrl(): string | null {
  const id = new URLSearchParams(window.location.search).get('city');
  return id && cities.some((c) => c.id === id) ? id : null;
}

function urlForCity(id: string | null): string {
  const params = new URLSearchParams(window.location.search);
  if (id) params.set('city', id);
  else params.delete('city');
  const qs = params.toString();
  return `${window.location.pathname}${qs ? `?${qs}` : ''}`;
}

function App() {
  const [selectedCountry, setSelectedCountry] = useState('all');
  const [selectedCityId, setSelectedCityId] = useState<string | null>(cityIdFromUrl);
  // Where focus was before a city opened, so closing the panel can hand it back.
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  // Opening a city from the closed state pushes a history entry, so the
  // browser's Back button (and Android's back gesture) closes the panel
  // instead of leaving the site. Switching cities while open replaces it.
  const pushedEntryRef = useRef(false);
  // A cafe picked from search: the panel opens with it expanded and marked.
  const [highlightCafe, setHighlightCafe] = useState<string | null>(null);

  const visibleIds = useMemo(
    () =>
      new Set(
        cities
          .filter((c) => selectedCountry === 'all' || c.country === selectedCountry)
          .map((c) => c.id),
      ),
    [selectedCountry],
  );

  const selectedCity = selectedCityId && visibleIds.has(selectedCityId)
    ? (cities.find((c) => c.id === selectedCityId) ?? null)
    : null;

  function restoreFocus() {
    const target = returnFocusRef.current;
    returnFocusRef.current = null;
    // The search box blurs itself after a pick, so fall back to it rather than leaving focus on <body>.
    (target?.isConnected ? target : searchInputRef.current)?.focus({ preventScroll: true });
  }

  function selectCity(city: CityStop, cafeName?: string) {
    if (selectedCountry !== 'all' && selectedCountry !== city.country) setSelectedCountry('all');
    const active = document.activeElement;
    if (!selectedCityId && active instanceof HTMLElement && active !== document.body) returnFocusRef.current = active;
    if (selectedCityId) {
      window.history.replaceState({ city: city.id }, '', urlForCity(city.id));
    } else {
      window.history.pushState({ city: city.id }, '', urlForCity(city.id));
      pushedEntryRef.current = true;
    }
    setSelectedCityId(city.id);
    setHighlightCafe(cafeName ?? null);
  }

  /** Closes the panel; with focusBack, focus returns to where it was before. */
  function closeCity(focusBack = true) {
    if (!selectedCityId) return;
    if (pushedEntryRef.current) {
      // Step back over our own entry; the popstate handler clears the city.
      pushedEntryRef.current = false;
      if (!focusBack) returnFocusRef.current = null;
      window.history.back();
      return;
    }
    window.history.replaceState(null, '', urlForCity(null));
    setSelectedCityId(null);
    if (focusBack) restoreFocus();
    else returnFocusRef.current = null;
  }

  useEffect(() => {
    function onPopState() {
      const id = cityIdFromUrl();
      setSelectedCityId(id);
      setHighlightCafe(null);
      if (!id) {
        pushedEntryRef.current = false;
        restoreFocus();
      }
    }
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const panelOpen = selectedCity !== null;

  // Escape closes the panel from anywhere; the search box stops the key
  // first while its own list is open.
  useEffect(() => {
    if (!panelOpen) return;
    function onKeyDown(evt: KeyboardEvent) {
      if (evt.key === 'Escape') closeCity();
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  });

  return (
    <main className="relative h-dvh w-full overflow-hidden bg-bg text-ink">
      {/*
        On mobile the header/filter/search stack is tall enough that it would
        otherwise sit right on top of the globe's usual pin band, which both
        hides pins and blocks taps from ever reaching the canvas underneath.
        Reserving that height here keeps every pin reachable. At sm, where
        those controls detach into their own corners, a smaller top inset
        still keeps the globe's upper edge clear of the big title. The bottom
        padding does the same for the "Drag to rotate" hint. Sideways
        phones (`short:`) get the same idea horizontally: the header takes a
        left column and the globe the space to its right.
      */}
      <div
        className={`globe-area box-border h-full w-full pt-[150px] pb-12 sm:pt-[120px] sm:pb-0 short:pt-0 short:pb-0 short:pl-[44%] ${
          panelOpen ? 'panel-open' : ''
        }`}
      >
        {hasWebGL ? (
          <GlobeBoundary>
            <Suspense fallback={<GlobeLoading />}>
              <Globe
                cities={cities}
                visibleIds={visibleIds}
                selectedCityId={selectedCityId}
                onSelectCity={(city) => selectCity(city)}
              />
            </Suspense>
          </GlobeBoundary>
        ) : (
          <GlobeUnavailable />
        )}
      </div>

      <div className="paper-grain pointer-events-none absolute inset-0 z-0" />

      <div
        className="pointer-events-none absolute inset-0 z-0"
        style={{
          background:
            'radial-gradient(ellipse 80% 60% at 10% 100%, rgba(107,74,43,0.1) 0%, transparent 55%), radial-gradient(ellipse 70% 50% at 100% 0%, rgba(107,74,43,0.08) 0%, transparent 55%)',
        }}
      />

      <div className="airmail-stripe pointer-events-none absolute inset-x-0 top-0 z-10" />
      <div className="airmail-stripe pointer-events-none absolute inset-x-0 bottom-0 z-10" />

      <div className="absolute inset-x-0 top-0 z-10 flex flex-col gap-2 p-4 sm:block sm:p-0 short:right-auto short:flex short:w-[44%] short:gap-3 short:py-5 short:pr-4 short:pl-6">
        <GlobeHeader totalCities={cities.length} totalCountries={countries.length} totalCafes={totalCafes} />

        <div className="flex flex-row items-start gap-2 sm:absolute sm:top-14 sm:right-14 sm:flex-col sm:items-end sm:gap-3 short:static short:flex-col short:items-start short:gap-2">
          <CountryFilter
            countries={countries}
            selectedCountry={selectedCountry}
            onCountryChange={(country) => {
              setSelectedCountry(country);
              closeCity(false);
            }}
            shownCount={visibleIds.size}
            totalCount={cities.length}
          />
          <CityFinder cities={cities} onSelectCity={selectCity} inputRef={searchInputRef} />
        </div>
      </div>

      <p
        hidden={!hasWebGL}
        className="pointer-events-none absolute bottom-8 left-8 z-10 text-[11px] tracking-[0.02em] text-ink-faint sm:bottom-12 sm:left-14 short:bottom-5 short:left-6"
      >
        Drag to rotate &bull; <span className="pointer-coarse:hidden">Scroll to zoom &bull; Click a mark</span>
        <span className="hidden pointer-coarse:inline">Pinch to zoom &bull; Tap a mark</span>
      </p>

      <div
        aria-hidden
        className="stamp-badge-dashed pointer-events-none absolute right-14 bottom-12 z-10 hidden h-[156px] w-[128px] flex-none flex-col items-center justify-center gap-2 rounded-sm bg-panel sm:flex short:hidden"
        style={{ transform: 'rotate(-3deg)' }}
      >
        <svg width="26" height="26" viewBox="0 0 24 24" fill="none">
          <path
            d="M12 3.5l2.6 5.3 5.8.8-4.2 4.1 1 5.8L12 16.8l-5.2 2.7 1-5.8-4.2-4.1 5.8-.8L12 3.5Z"
            className="stroke-brass"
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
        </svg>
        <span className="text-[11px] font-semibold tracking-[0.08em] text-brass uppercase">Top marks</span>
        <span className="font-serif text-[21px] font-semibold text-ink">{fiveStarCafes}</span>
        <span className="text-[11px] font-semibold tracking-[0.06em] text-brass uppercase">5-star cafes</span>
      </div>

      <DetailPanel
        key={selectedCity?.id ?? 'none'}
        city={selectedCity}
        highlightCafe={highlightCafe}
        onClose={() => closeCity()}
      />
    </main>
  );
}

export default App;

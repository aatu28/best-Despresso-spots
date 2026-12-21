import { useEffect, useRef, useState } from 'react';
import type { CityStop } from '../types/city';

interface DetailPanelProps {
  city: CityStop | null;
  /** A cafe picked from search: opened and marked when the panel appears. */
  highlightCafe: string | null;
  onClose: () => void;
}

function formatCoord(lat: number, lon: number): string {
  const latDir = lat >= 0 ? 'N' : 'S';
  const lonDir = lon >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(2)}°${latDir}, ${Math.abs(lon).toFixed(2)}°${lonDir}`;
}

// A search URL rather than a stored place link, so there's nothing per-cafe to
// keep in sync; Maps resolves name + city to the listing (or a short list).
function mapsUrl(cafeName: string, city: CityStop): string {
  const query = `${cafeName}, ${city.city}, ${city.country}`;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

function StarRating({ rating }: { rating: number }) {
  return (
    <span aria-label={`Rated ${rating} out of 5`} className="flex gap-0.5 text-[11px] leading-none">
      {Array.from({ length: 5 }, (_, i) => (
        <span key={i} aria-hidden className={i < rating ? 'text-accent' : 'text-ink-faint'}>
          ★
        </span>
      ))}
    </span>
  );
}

function averageRating(city: CityStop): { average: number; count: number } | null {
  const ratings = city.cafes.flatMap((cafe) => (cafe.rating ? [cafe.rating] : []));
  if (ratings.length === 0) return null;
  return { average: ratings.reduce((a, b) => a + b, 0) / ratings.length, count: ratings.length };
}

const DRAG_THRESHOLD_PX = 30;

// Phones get the system share sheet (Messages, WhatsApp, AirDrop...);
// desktops keep the plain copy, where share sheets are thin or missing.
const canShare =
  typeof navigator !== 'undefined' &&
  typeof navigator.share === 'function' &&
  window.matchMedia('(pointer: coarse)').matches;

export default function DetailPanel({ city, highlightCafe, onClose }: DetailPanelProps) {
  const open = city !== null;
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(highlightCafe ? [highlightCafe] : []));
  const highlightRef = useRef<HTMLLIElement>(null);
  const [copied, setCopied] = useState(false);
  // Phones only: the sheet opens at half height so the globe and its selected
  // pin stay visible above it; drag the handle up (or tap it) for the full list.
  const [sheetFull, setSheetFull] = useState(false);
  const dragStartY = useRef<number | null>(null);
  const suppressClick = useRef(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const rating = city ? averageRating(city) : null;

  // The panel remounts per city (App keys it by id), so this moves focus to
  // the new city's name each time one opens; screen readers announce it.
  useEffect(() => {
    if (open) headingRef.current?.focus({ preventScroll: true });
    // Bring a searched-for cafe into view inside the panel's own scroll area.
    const item = highlightRef.current;
    const panel = item?.closest('aside');
    if (item && panel) {
      panel.scrollTop = item.getBoundingClientRect().top - panel.getBoundingClientRect().top + panel.scrollTop - 24;
    }
  }, [open]);

  function onHandlePointerDown(evt: React.PointerEvent) {
    dragStartY.current = evt.clientY;
  }

  function onHandlePointerUp(evt: React.PointerEvent) {
    if (dragStartY.current === null) return;
    const dy = evt.clientY - dragStartY.current;
    dragStartY.current = null;
    if (Math.abs(dy) < DRAG_THRESHOLD_PX) return;
    suppressClick.current = true;
    if (dy < 0) setSheetFull(true);
    else if (sheetFull) setSheetFull(false);
    else onClose();
  }

  function onHandleClick() {
    if (suppressClick.current) {
      suppressClick.current = false;
      return;
    }
    setSheetFull((full) => !full);
  }

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(timer);
  }, [copied]);

  function toggle(name: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  }

  async function copyLink() {
    if (!city) return;
    const url = new URL(window.location.href);
    url.searchParams.set('city', city.id);
    if (canShare) {
      try {
        await navigator.share({ title: `${city.city} · D-espresso Spots`, url: url.toString() });
        return;
      } catch (err) {
        // Dismissing the sheet is not a failure; anything else falls through to copying.
        if (err instanceof DOMException && err.name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(url.toString());
      setCopied(true);
    } catch {
      // clipboard access can be denied (permissions, insecure context); fail quietly
    }
  }

  // On portrait phones the full-height sheet stops at 150px, where App's
  // mobile header ends, so it never cuts through the search box.
  return (
    <aside
      aria-labelledby={city ? 'detail-panel-title' : undefined}
      inert={!open}
      className={`detail-panel absolute inset-x-0 bottom-0 z-30 flex flex-col gap-5 overflow-y-auto border-t border-panel-border bg-panel p-6 pt-3 shadow-2xl sm:inset-x-auto sm:top-0 sm:right-0 sm:h-full sm:max-h-none sm:pt-12 ${
        sheetFull ? 'h-[calc(100dvh-150px)]' : 'h-[50dvh]'
      } sm:w-[min(400px,90vw)] sm:border-t-0 sm:border-l sm:p-10 sm:py-12 short:inset-x-auto short:top-0 short:right-0 short:h-full short:max-h-none short:w-[min(400px,70vw)] short:gap-4 short:border-t-0 short:border-l short:p-6 ${
        open
          ? 'translate-y-0 sm:translate-x-0 short:translate-x-0'
          : 'translate-y-full sm:translate-x-full sm:translate-y-0 short:translate-x-full short:translate-y-0'
      }`}
    >
      {city && (
        <button
          type="button"
          aria-label={sheetFull ? 'Show less of the panel' : 'Show more of the panel'}
          aria-expanded={sheetFull}
          onPointerDown={onHandlePointerDown}
          onPointerUp={onHandlePointerUp}
          onPointerCancel={() => (dragStartY.current = null)}
          onClick={onHandleClick}
          className="-mx-6 -mt-3 -mb-3 flex h-11 flex-none touch-none items-center justify-center sm:hidden short:hidden"
        >
          <span aria-hidden className="h-1 w-10 rounded-full bg-ink-faint" />
        </button>
      )}

      <div className="flex flex-none items-center gap-2">
        {city && (
          <button
            onClick={copyLink}
            className="-ml-3 flex h-11 items-center gap-1.5 rounded-full px-3 text-[13px] text-ink-faint hover:bg-tag-bg hover:text-ink"
          >
            <svg aria-hidden width="13" height="13" viewBox="0 0 14 14" fill="none">
              <path
                d="M5.8 8.2L8.2 5.8M6.4 3.6L7.1 2.9a2.2 2.2 0 0 1 3.1 3.1l-1.3 1.3M7.6 10.4l-.7.7a2.2 2.2 0 0 1-3.1-3.1l1.3-1.3"
                stroke="currentColor"
                strokeWidth="1.2"
                strokeLinecap="round"
              />
            </svg>
            {copied ? 'Link copied' : canShare ? 'Share' : 'Copy link'}
          </button>
        )}
        <button
          onClick={onClose}
          aria-label="Close"
          className="panel-close-btn ml-auto flex h-11 w-11 flex-none items-center justify-center rounded-sm text-lg text-ink"
        >
          &times;
        </button>
      </div>

      {city && (
        <div className="flex flex-1 flex-col gap-5">
          <div className="flex flex-col gap-2.5">
            <div className="text-[11px] font-semibold tracking-[0.16em] text-accent uppercase">
              {city.country}
            </div>
            <h2
              id="detail-panel-title"
              ref={headingRef}
              tabIndex={-1}
              className="font-serif text-[40px] leading-[1] font-medium text-balance outline-none short:text-[30px]"
            >
              {city.city}
            </h2>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[14px] text-ink-soft">
              <span>
                {city.cafes.length} cafe{city.cafes.length === 1 ? '' : 's'} visited
              </span>
              {rating && (
                <>
                  <span aria-hidden>&middot;</span>
                  <span>
                    <span className="text-accent" aria-hidden>
                      ★
                    </span>{' '}
                    {rating.average.toFixed(1)} average
                    <span className="text-ink-faint">
                      {' '}
                      from {rating.count} rating{rating.count === 1 ? '' : 's'}
                    </span>
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="h-px bg-line" />

          <ul className="flex flex-col gap-2.5">
            {city.cafes.map((cafe, i) => {
              const isOpen = expanded.has(cafe.name);
              const hasDescription = cafe.description && cafe.description !== 'UNVERIFIED';
              const detailsId = `cafe-details-${city.id}-${i}`;
              const highlighted = cafe.name === highlightCafe;
              return (
                <li
                  key={cafe.name}
                  ref={highlighted ? highlightRef : undefined}
                  className={`rounded-xl border transition-colors hover:bg-tag-bg ${
                    highlighted ? 'border-accent bg-tag-bg' : 'border-panel-border'
                  }`}
                >
                  <button
                    onClick={() => toggle(cafe.name)}
                    aria-expanded={isOpen}
                    aria-controls={detailsId}
                    className="w-full rounded-xl px-[18px] py-4 text-left"
                  >
                    <span className="flex items-center justify-between gap-3">
                      <span className="flex flex-col gap-1">
                        <span className="text-[15px] leading-[1.35] font-medium text-ink">{cafe.name}</span>
                        {cafe.rating ? (
                          <StarRating rating={cafe.rating} />
                        ) : (
                          <span className="text-[11px] leading-none text-ink-faint italic">Not rated yet</span>
                        )}
                      </span>
                      <span
                        aria-hidden
                        className="flex h-5 w-5 flex-none items-center justify-center rounded-full border text-[13px] text-accent"
                        style={{ borderColor: 'color-mix(in srgb, var(--color-accent) 50%, transparent)' }}
                      >
                        {isOpen ? '−' : '+'}
                      </span>
                    </span>
                  </button>
                  {/* inert while collapsed so the hidden Maps link isn't tab-reachable */}
                  <div id={detailsId} inert={!isOpen} className={`cafe-description ${isOpen ? 'is-open' : ''}`}>
                    <div>
                      <div className="flex flex-col items-start gap-3 px-[18px] pb-4">
                        <p className="text-[13.5px] leading-[1.6] text-ink-faint">
                          {hasDescription ? cafe.description : 'No verified details yet.'}
                        </p>
                        <a
                          href={mapsUrl(cafe.name, city)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="-my-2 inline-flex min-h-11 items-center gap-1.5 text-[13px] font-medium text-accent hover:underline"
                        >
                          <svg aria-hidden width="12" height="12" viewBox="0 0 12 12" fill="none">
                            <path
                              d="M6 11s3.75-3.4 3.75-6.25a3.75 3.75 0 1 0-7.5 0C2.25 7.6 6 11 6 11Z"
                              stroke="currentColor"
                              strokeWidth="1.1"
                            />
                            <circle cx="6" cy="4.75" r="1.3" stroke="currentColor" strokeWidth="1.1" />
                          </svg>
                          Open in Google Maps
                          <span className="sr-only"> (opens in a new tab)</span>
                        </a>
                      </div>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>

          <div className="flex-1" />

          <div className="flex items-center justify-end">
            <div className="text-[12px] tracking-[0.02em] text-ink-faint tabular-nums">
              {formatCoord(city.latitude, city.longitude)}
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}

import { useEffect, useRef, useState } from 'react';
import type { CityStop } from '../types/city';

interface CityFinderProps {
  cities: CityStop[];
  /** cafeName is set when the pick came from a cafe-name match. */
  onSelectCity: (city: CityStop, cafeName?: string) => void;
  /** Lets the app return focus here when the detail panel closes. */
  inputRef: React.RefObject<HTMLInputElement | null>;
}

// Letters like ł and ß are distinct characters, not base letter + accent,
// so NFD alone doesn't fold them.
const NON_DECOMPOSING: Record<string, string> = { ł: 'l', ß: 'ss', đ: 'd', ø: 'o' };

function fold(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/[łßđø]/g, (ch) => NON_DECOMPOSING[ch]);
}

function optionId(city: CityStop): string {
  return `city-option-${city.id}`;
}

export default function CityFinder({ cities, onSelectCity, inputRef }: CityFinderProps) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);

  const q = fold(query.trim());
  const matches = q
    ? cities
        .filter(
          (c) =>
            fold(c.city).includes(q) ||
            fold(c.country).includes(q) ||
            c.cafes.some((cafe) => fold(cafe.name).includes(q)),
        )
        .sort((a, b) => a.city.localeCompare(b.city))
    : [...cities].sort((a, b) => a.country.localeCompare(b.country) || a.city.localeCompare(b.city));

  // When the query hits a cafe rather than the city or country, the row
  // names that cafe, and picking it opens the panel on it.
  function matchedCafe(city: CityStop): string | undefined {
    if (!q || fold(city.city).includes(q) || fold(city.country).includes(q)) return undefined;
    return city.cafes.find((cafe) => fold(cafe.name).includes(q))?.name;
  }

  useEffect(() => {
    setActiveIndex(0);
  }, [query, open]);

  // Keep the keyboard-highlighted option scrolled into view.
  const activeCity = open ? matches[activeIndex] : undefined;
  useEffect(() => {
    // Scrolls the list itself rather than calling scrollIntoView, which would
    // also scroll the page's overflow-hidden ancestors on a phone.
    const option = activeCity && document.getElementById(optionId(activeCity));
    const list = option?.closest('ul');
    if (!option || !list) return;
    const top = option.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (top + option.offsetHeight > list.scrollTop + list.clientHeight)
      list.scrollTop = top + option.offsetHeight - list.clientHeight;
  }, [activeCity]);

  useEffect(() => {
    function onDocPointerDown(evt: PointerEvent) {
      if (rootRef.current && !rootRef.current.contains(evt.target as Node)) setOpen(false);
    }
    document.addEventListener('pointerdown', onDocPointerDown);
    return () => document.removeEventListener('pointerdown', onDocPointerDown);
  }, []);

  function select(city: CityStop) {
    onSelectCity(city, matchedCafe(city));
    setQuery('');
    setOpen(false);
    inputRef.current?.blur();
  }

  function onKeyDown(evt: React.KeyboardEvent<HTMLInputElement>) {
    if (evt.key === 'ArrowDown') {
      evt.preventDefault();
      setOpen(true);
      setActiveIndex((i) => Math.min(i + 1, matches.length - 1));
    } else if (evt.key === 'ArrowUp') {
      evt.preventDefault();
      setActiveIndex((i) => Math.max(i - 1, 0));
    } else if (evt.key === 'Enter') {
      evt.preventDefault();
      const city = matches[activeIndex];
      if (city) select(city);
    } else if (evt.key === 'Escape') {
      // Only this box's list closes; the detail panel's Escape handler waits for the next press.
      if (open) evt.stopPropagation();
      setOpen(false);
      inputRef.current?.blur();
    }
  }

  let lastCountry: string | null = null;

  return (
    <div ref={rootRef} className="relative min-w-0 flex-1 sm:w-[260px] sm:flex-none short:w-full">
      <div className="relative flex items-center">
        <svg
          aria-hidden
          width="14"
          height="14"
          viewBox="0 0 14 14"
          fill="none"
          className="pointer-events-none absolute left-3.5 text-ink-faint"
        >
          <circle cx="6" cy="6" r="4.75" stroke="currentColor" strokeWidth="1.3" />
          <path d="M9.5 9.5L13 13" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
        </svg>
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls="city-finder-listbox"
          aria-autocomplete="list"
          aria-activedescendant={activeCity ? optionId(activeCity) : undefined}
          aria-label="Find a city or cafe"
          placeholder="Find a city or cafe…"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
          className={`h-11 w-full rounded-full border border-panel-border bg-panel pl-9 text-[16px] text-ink placeholder:text-ink-faint focus-visible:outline-2 focus-visible:outline-accent sm:text-[14px] ${
            query ? 'pr-11' : 'pr-4'
          }`}
        />
        {query && (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => {
              setQuery('');
              inputRef.current?.focus();
            }}
            className="absolute right-0 flex h-11 w-11 items-center justify-center rounded-full text-[15px] text-ink-faint hover:text-ink"
          >
            &times;
          </button>
        )}
      </div>

      {open && (
        <ul
          id="city-finder-listbox"
          role="listbox"
          // On sideways phones there's no room below the search box, so the list opens over the globe side instead.
          className="absolute top-[calc(100%+8px)] right-0 z-20 max-h-80 w-full overflow-y-auto rounded-xl border border-panel-border bg-panel py-1.5 shadow-lg short:fixed short:top-4 short:right-4 short:bottom-4 short:left-[calc(44%+16px)] short:max-h-none short:w-auto"
        >
          {matches.length === 0 && (
            <li className="px-4 py-3 text-[13px] text-ink-faint">No cities or cafes match "{query}".</li>
          )}
          {matches.map((city, i) => {
            const cafe = matchedCafe(city);
            const showHeader = !q && city.country !== lastCountry;
            lastCountry = city.country;
            return (
              <li key={city.id} role="presentation">
                {showHeader && (
                  <div
                    aria-hidden
                    className="px-4 pt-2.5 pb-1 text-[10px] font-semibold tracking-[0.12em] text-accent uppercase"
                  >
                    {city.country}
                  </div>
                )}
                <button
                  type="button"
                  id={optionId(city)}
                  tabIndex={-1}
                  role="option"
                  aria-selected={i === activeIndex}
                  onMouseEnter={() => setActiveIndex(i)}
                  onClick={() => select(city)}
                  className={`flex min-h-11 w-full items-center justify-between gap-3 px-4 py-2 text-left text-[14px] ${
                    i === activeIndex ? 'bg-tag-bg text-ink' : 'text-ink-soft'
                  }`}
                >
                  {cafe ? (
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate">{cafe}</span>
                      <span className="text-[12px] text-ink-faint">
                        {city.city} &middot; {city.country}
                      </span>
                    </span>
                  ) : (
                    <span>
                      {city.city}
                      {q && <span className="text-ink-faint"> &middot; {city.country}</span>}
                    </span>
                  )}
                  <span className="flex-none text-[11px] text-ink-faint tabular-nums">
                    {cafe ? 'cafe' : city.cafes.length}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

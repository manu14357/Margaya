// Pure helpers for the wallboard screen: which slide comes next, how long it
// stays, the clock and the calendar days. Kept free of React so the rules
// are unit-tested on their own.

export type RotatingSlide = { index: number; dwellSeconds: number };

/** The shortest time a slide stays, whatever the server says. */
export const MIN_DWELL_MS = 5_000;

/** The position (in `slides`) after `position`, wrapping round. */
export function nextPosition(position: number, count: number): number {
  if (count <= 0) return 0;
  return (position + 1) % count;
}

/**
 * Keeps showing the same slide after the list changes (a slide added,
 * removed or reordered): its new position, else the one now at the old
 * position, else the first.
 */
export function followSlide(
  slides: readonly RotatingSlide[],
  shownIndex: number | null,
  oldPosition: number,
): number {
  if (slides.length === 0) return 0;
  const found = slides.findIndex((slide) => slide.index === shownIndex);
  if (found >= 0) return found;
  return oldPosition < slides.length ? oldPosition : 0;
}

export function dwellMs(slide: RotatingSlide | undefined): number {
  if (!slide) return MIN_DWELL_MS;
  return Math.max(MIN_DWELL_MS, Math.round(slide.dwellSeconds * 1000));
}

/** HH:MM in a time zone, falling back to the device's zone. */
export function formatClock(
  date: Date,
  timeZone: string,
  locale?: string,
): string {
  const options: Intl.DateTimeFormatOptions = {
    hour: "2-digit",
    minute: "2-digit",
  };
  try {
    return new Intl.DateTimeFormat(locale, { ...options, timeZone }).format(
      date,
    );
  } catch {
    return new Intl.DateTimeFormat(locale, options).format(date);
  }
}

/** `count` days (YYYY-MM-DD) from `today`, for the calendar slide. */
export function calendarDays(today: string, count: number): string[] {
  const [year, month, day] = today.split("-").map(Number);
  if (!year || !month || !day) return [];
  const start = Date.UTC(year, month - 1, day);
  return Array.from({ length: count }, (_, offset) =>
    new Date(start + offset * 86_400_000).toISOString().slice(0, 10),
  );
}

/** The day (YYYY-MM-DD) of an instant in a time zone. */
export function dayIn(value: string | Date, timeZone: string): string {
  const date = typeof value === "string" ? new Date(value) : value;
  try {
    // en-CA formats as YYYY-MM-DD.
    return new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

/** A number for a tile: whole numbers plain, others with one decimal. */
export function formatTileValue(value: number | null, locale?: string): string {
  if (value === null) return "–";
  // Rounded first: -0.04 would read "-0".
  const shown = Math.round(value * 10) / 10 || 0;
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(
    shown,
  );
}

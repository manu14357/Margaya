// Calendar days in the plan's own time zone, never the browser's: a planner
// in another country sees the same columns as the people on the floor.

export type WeekStart = 0 | 1 | 2 | 3 | 4 | 5 | 6;

const DAY_MS = 86_400_000;
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let known = formatters.get(timeZone);
  if (!known) {
    known = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(timeZone, known);
  }
  return known;
}

type WallClock = { day: string; hour: number; minute: number; second: number };

export function wallClock(instant: number, timeZone: string): WallClock {
  const parts: Record<string, string> = {};
  for (const { type, value } of formatter(timeZone).formatToParts(instant)) {
    parts[type] = value;
  }
  return {
    day: `${parts.year}-${parts.month}-${parts.day}`,
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    second: Number(parts.second),
  };
}

/** The calendar day (YYYY-MM-DD) an instant falls on. */
export const dayOf = (instant: number, timeZone: string) =>
  wallClock(instant, timeZone).day;

const utc = (day: string) => Date.parse(`${day}T00:00:00Z`);

/** Wall clock minus UTC at an instant. */
function offsetAt(instant: number, timeZone: string): number {
  const second = Math.floor(instant / 1000) * 1000;
  const clock = wallClock(second, timeZone);
  const asUtc =
    utc(clock.day) +
    ((clock.hour * 60 + clock.minute) * 60 + clock.second) * 1000;
  return asUtc - second;
}

/**
 * The instant a day reaches `minutes` past midnight. A time a clock change
 * skips is the moment just after it; a repeated one is the first.
 */
export function instantAt(
  day: string,
  minutes: number,
  timeZone: string,
): number {
  const wall = utc(day) + minutes * 60_000;
  // The offsets in force on either side of any change near that time.
  const candidates = [
    wall - offsetAt(wall - DAY_MS, timeZone),
    wall - offsetAt(wall + DAY_MS, timeZone),
  ];
  const exact = candidates.filter(
    (instant) => instant + offsetAt(instant, timeZone) === wall,
  );
  return exact.length > 0 ? Math.min(...exact) : Math.max(...candidates);
}

export const startOfDay = (day: string, timeZone: string) =>
  instantAt(day, 0, timeZone);

export const addDays = (day: string, count: number) =>
  new Date(utc(day) + count * DAY_MS).toISOString().slice(0, 10);

export const daysBetween = (from: string, to: string) =>
  Math.round((utc(to) - utc(from)) / DAY_MS);

/** 0 is Sunday. */
export const weekdayOf = (day: string) => new Date(utc(day)).getUTCDay();

export const startOfWeek = (day: string, weekStartsOn: WeekStart) =>
  addDays(day, -((weekdayOf(day) - weekStartsOn + 7) % 7));

export const isDay = (value: string | undefined): value is string =>
  value !== undefined &&
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(utc(value)) &&
  addDays(value, 0) === value;

/** The value of a datetime-local field, in the plan's zone. */
export function toZonedInput(iso: string | null, timeZone: string): string {
  if (!iso) return "";
  const { day, hour, minute } = wallClock(Date.parse(iso), timeZone);
  const two = (value: number) => String(value).padStart(2, "0");
  return `${day}T${two(hour)}:${two(minute)}`;
}

export function fromZonedInput(value: string, timeZone: string): string | null {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/.exec(value);
  if (!match?.[1] || !isDay(match[1])) return null;
  const minutes = Number(match[2]) * 60 + Number(match[3]);
  return new Date(instantAt(match[1], minutes, timeZone)).toISOString();
}

// Calendar days as YYYY-MM-DD strings, worked out in UTC so no clock or
// time zone leaks in. Weeks start on Monday and carry their ISO number.

const DAY_MS = 86_400_000;

const toMs = (day: string) => Date.parse(`${day}T00:00:00Z`);
const fromMs = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function addDays(day: string, days: number): string {
  return fromMs(toMs(day) + days * DAY_MS);
}

/** Whole days from `from` to `to`; negative when `to` is earlier. */
export function daysBetween(from: string, to: string): number {
  return Math.round((toMs(to) - toMs(from)) / DAY_MS);
}

/** The Monday of the day's week. */
export function mondayOf(day: string): string {
  const weekday = new Date(toMs(day)).getUTCDay();
  return addDays(day, -((weekday + 6) % 7));
}

/** The ISO week number (1 to 53). */
export function isoWeek(day: string): number {
  const date = new Date(toMs(day));
  const weekday = (date.getUTCDay() + 6) % 7;
  // The Thursday of the same week decides the year.
  date.setUTCDate(date.getUTCDate() - weekday + 3);
  const firstThursday = new Date(Date.UTC(date.getUTCFullYear(), 0, 4));
  const firstWeekday = (firstThursday.getUTCDay() + 6) % 7;
  firstThursday.setUTCDate(firstThursday.getUTCDate() - firstWeekday + 3);
  return 1 + Math.round((+date - +firstThursday) / (7 * DAY_MS));
}

export const isDay = (value: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(toMs(value)) &&
  fromMs(toMs(value)) === value;

export const laterDay = (a: string, b: string) => (a > b ? a : b);
export const earlierDay = (a: string, b: string) => (a < b ? a : b);

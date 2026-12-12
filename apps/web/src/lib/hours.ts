import {
  addDays,
  dayOf,
  isDay,
  startOfWeek,
  wallClock,
} from "@/lib/schedule/zoned";
import { MAX_LOGGED_SECONDS, parseDurationInput } from "./time-entry/duration";

// Weeks and typed hours of the attendance and weeks screens. A week runs
// from Monday to Sunday and is named by its Monday, as the API does.

const ownZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

export const thisMonday = (now = Date.now(), timeZone = ownZone()) =>
  startOfWeek(dayOf(now, timeZone), 1);

/** The Monday of a day from the address; this week's when it isn't one. */
export const mondayIn = (day: string | undefined, now = Date.now()) =>
  isDay(day) ? startOfWeek(day, 1) : thisMonday(now);

export const daysOfWeek = (monday: string) =>
  Array.from({ length: 7 }, (_, index) => addDays(monday, index));

/** Typed hours as seconds, "0" among them; null when they can't be read. */
export function readHours(text: string): number | null {
  if (/^0+\s*(h|m)?$/i.test(text.trim())) return 0;
  const seconds = parseDurationInput(text);
  return seconds !== null && seconds <= MAX_LOGGED_SECONDS ? seconds : null;
}

/** Seconds the way `readHours` reads them back: "1h 30m". */
export function typeHours(seconds: number): string {
  const minutes = Math.round(Math.max(0, seconds) / 60);
  const rest = minutes % 60;
  const hours = Math.floor(minutes / 60);
  if (hours === 0) return `${rest}m`;
  return rest === 0 ? `${hours}h` : `${hours}h ${rest}m`;
}

/** Minutes past midnight in a zone, for the time of a tap. */
export function minutesOfDay(instant: number, timeZone: string) {
  const { hour, minute } = wallClock(instant, timeZone);
  return hour * 60 + minute;
}

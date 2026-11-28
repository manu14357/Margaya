import { calendarDay } from "@margaya/editor-schema";
import { formatDate } from "@/lib/format";

// Calendar days for the page date chip: stored as YYYY-MM-DD, picked and
// shown in the reader's own time zone and locale.

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

/** The local calendar day of `date`, as YYYY-MM-DD. */
export function toCalendarDay(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Today plus `days` (negative for the past), in local time. */
export function dayFromToday(days: number, now: Date = new Date()): string {
  const date = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  date.setDate(date.getDate() + days);
  return toCalendarDay(date);
}

/** Local midnight of a stored day, or null when it isn't one. */
export function calendarDayToDate(day: string): Date | null {
  const valid = calendarDay(day);
  if (!valid) return null;
  const [year, month, date] = valid.split("-").map(Number) as [
    number,
    number,
    number,
  ];
  return new Date(year, month - 1, date);
}

/** "Nov 27, 2026" in the reader's locale (the stored text when invalid). */
export function formatCalendarDay(day: string, locale?: string): string {
  const date = calendarDayToDate(day);
  if (!date) return day;
  return formatDate(
    date,
    { year: "numeric", month: "short", day: "numeric" },
    locale,
  );
}

/** "Friday, November 27, 2026": the chip's full label. */
export function formatCalendarDayLong(day: string, locale?: string): string {
  const date = calendarDayToDate(day);
  if (!date) return day;
  return formatDate(date, { dateStyle: "full" }, locale);
}

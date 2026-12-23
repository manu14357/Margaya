import { formatDate } from "@/lib/format";

// Order windows are instants; the form edits them in the viewer's local time
// with datetime-local inputs.

/** ISO instant → the value of a datetime-local input, in local time. */
export function toLocalInput(iso: string | null | undefined) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** A datetime-local value → ISO instant, or null when empty or invalid. */
export function fromLocalInput(value: string) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

// Display: the app's own formats ("Dec 9" this year, "Dec 9, 2025" in any
// other), never the locale's numeric short date ("12/9/26").

function dateOptions(date: Date, now: Date): Intl.DateTimeFormatOptions {
  return date.getFullYear() === now.getFullYear()
    ? { month: "short", day: "numeric" }
    : { month: "short", day: "numeric", year: "numeric" };
}

/** A calendar day ("YYYY-MM-DD", no time zone), or a dash. */
export function formatDay(
  value: string | null | undefined,
  locale?: string,
  now: Date = new Date(),
) {
  const match = value ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value) : null;
  if (!match) return "—";
  const date = new Date(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
  );
  return formatDate(date, dateOptions(date, now), locale);
}

/** The short name of a weekday, 0 = Sunday as the API counts them. */
export function weekdayName(day: number, locale?: string) {
  // 1 January 2023 was a Sunday.
  return formatDate(
    new Date(Date.UTC(2023, 0, 1 + day)),
    { weekday: "short", timeZone: "UTC" },
    locale,
  );
}

/** An instant as a date (year when not this one) and a time, or a dash. */
export function formatWhen(
  iso: string | null | undefined,
  locale?: string,
  now: Date = new Date(),
) {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return formatDate(
    date,
    { ...dateOptions(date, now), hour: "numeric", minute: "2-digit" },
    locale,
  );
}

/** Whether a due date's whole day is over, in the viewer's local time. */
export function isPastDue(
  iso: string | null | undefined,
  now: Date = new Date(),
) {
  if (!iso) return false;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return false;
  const nextDay = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate() + 1,
  );
  return nextDay <= now;
}

/** An instant's date only (a task due date), or a dash. */
export function formatDueDay(
  iso: string | null | undefined,
  locale?: string,
  now: Date = new Date(),
) {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return formatDate(date, dateOptions(date, now), locale);
}

import { formatDate } from "@/lib/format";

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A costing date in the reader's language: "Dec 9" this year, "Dec 9, 2025"
 * otherwise, or always with the year (`withYear`) where a date stands alone,
 * such as the lock date. Calendar days ("2026-12-09") are read as that day
 * everywhere, not as UTC midnight shifted into the reader's zone.
 */
export function formatCostDate(
  value: string,
  locale: string | undefined,
  {
    withYear = false,
    now = new Date(),
  }: { withYear?: boolean; now?: Date } = {},
): string {
  const isDay = DAY.test(value);
  const date = new Date(isDay ? `${value}T00:00:00Z` : value);
  if (Number.isNaN(date.getTime())) return value;
  const year = isDay ? date.getUTCFullYear() : date.getFullYear();
  return formatDate(
    date,
    {
      month: "short",
      day: "numeric",
      ...(withYear || year !== now.getFullYear()
        ? { year: "numeric" as const }
        : {}),
      ...(isDay ? { timeZone: "UTC" } : {}),
    },
    locale,
  );
}

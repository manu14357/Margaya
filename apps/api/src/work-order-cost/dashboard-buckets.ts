import { shiftDate } from "../utils/calendar-date";

/** Longer than this many days, the charts show weeks. */
const DAILY_UP_TO = 31;

/** The days (or Mondays) a chart of `days` days up to today shows. */
export function dashboardBuckets(
  today: string,
  days: number,
): { from: string; unit: "day" | "week"; buckets: string[] } {
  const unit = days <= DAILY_UP_TO ? "day" : "week";
  let from = shiftDate(today, 1 - days);
  if (unit === "week") {
    const weekday = new Date(`${from}T00:00:00Z`).getUTCDay();
    from = shiftDate(from, -((weekday + 6) % 7));
  }
  const buckets: string[] = [];
  for (let at = from; at <= today; at = shiftDate(at, unit === "day" ? 1 : 7)) {
    buckets.push(at);
  }
  return { from, unit, buckets };
}

import { HTTPException } from "hono/http-exception";
import { z } from "../openapi";
import { daySpan, isValidDateString, shiftDate } from "../utils/calendar-date";

// The period of a maintenance report (KPIs, OEE). The figures walk its days
// and expand working hours per day, for the period and the one before it, so
// its length is limited: an unlimited one would hold up the whole server.

const FIRST_DAY = "2000-01-01";
const LAST_DAY = "2100-12-31";
const DEFAULT_DAYS = 30;
/** Two years, a leap day included, both ends counted. */
export const MAX_REPORT_DAYS = 731;

export const PERIOD_TOO_LONG = "The period can be at most 2 years long";

export const reportDay = z
  .string()
  .refine(
    (value) =>
      isValidDateString(value) && value >= FIRST_DAY && value <= LAST_DAY,
    { message: "Use a date between 2000 and 2100, like 2026-01-31" },
  );

/** The days asked for, the last 30 up to `today` by default. */
export function reportPeriod(
  query: { from?: string; to?: string },
  today: string,
): { from: string; to: string } {
  const to = query.to ?? today;
  const from =
    query.from && query.from <= to
      ? query.from
      : shiftDate(to, 1 - DEFAULT_DAYS);
  if (daySpan(from, to) + 1 > MAX_REPORT_DAYS) {
    throw new HTTPException(400, { message: `from: ${PERIOD_TOO_LONG}` });
  }
  return { from, to };
}

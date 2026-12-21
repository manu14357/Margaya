// What the API accepts as the period of a maintenance report
// (apps/api/src/maintenance/report-period.ts): a day between 2000 and 2100,
// at most two years. Checked while typing too, since a date input reports
// the year 0002 on the way to 2026.

const FIRST_DAY = "2000-01-01";
const LAST_DAY = "2100-12-31";
const MAX_DAYS = 731;

export type ReportPeriodProblem = "year" | "long";

const daysFromEpoch = (day: string) => Date.parse(day) / 86_400_000;

export function reportPeriodProblem(
  from: string,
  to: string,
): ReportPeriodProblem | null {
  const outside = (day: string) =>
    day !== "" && (day < FIRST_DAY || day > LAST_DAY);
  if (outside(from) || outside(to)) return "year";
  if (from && to && daysFromEpoch(to) - daysFromEpoch(from) + 1 > MAX_DAYS) {
    return "long";
  }
  return null;
}

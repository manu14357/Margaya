import { multiplyDecimal, roundDecimal } from "@margaya/apps";
import type { ContractFeeFrequency } from "../database/schema";
import { shiftDate } from "../utils/calendar-date";

// The periods of a contract's fee as plain date arithmetic, tested on its
// own. A period starts on its billing day and ends the day before the same
// day one, three or twelve months later (the 31st becomes the month's last
// day where the month is shorter).

export const FEE_MONTHS: Record<ContractFeeFrequency, number> = {
  monthly: 1,
  quarterly: 3,
  yearly: 12,
};

const lastDayOf = (year: number, month: number) =>
  new Date(Date.UTC(year, month, 0)).getUTCDate();
const partsOf = (date: string) =>
  date.split("-").map(Number) as [number, number, number];

/**
 * The day of the month a contract is billed on. A fee of the 31st is billed
 * on 28 February and then on 31 March again: the day comes from the periods
 * billed before, or from the start of the contract while there are none.
 */
export function billingDay(
  next: string,
  before: { startsOn: string; billed: readonly string[] },
): number {
  const [year, month, day] = partsOf(next);
  if (day < lastDayOf(year, month)) return day;
  const earlier = before.billed.length > 0 ? before.billed : [before.startsOn];
  return Math.max(day, ...earlier.map((date) => partsOf(date)[2]));
}

/**
 * `date` moved by whole months, kept within the target month. `on` is the
 * day of the month to land on; left out, the date's own.
 */
export function shiftMonths(date: string, months: number, on?: number): string {
  const [year, month, ownDay] = partsOf(date);
  const day = on ?? ownDay;
  const index = year * 12 + (month - 1) + months;
  const targetYear = Math.floor(index / 12);
  const targetMonth = index - targetYear * 12;
  const last = lastDayOf(targetYear, targetMonth + 1);
  const pad = (value: number, width = 2) => String(value).padStart(width, "0");
  return `${pad(targetYear, 4)}-${pad(targetMonth + 1)}-${pad(Math.min(day, last))}`;
}

export type FeePeriod = { periodStart: string; periodEnd: string };

/** The period that starts on `start` of a fee billed on day `on`. */
export function feePeriod(
  start: string,
  frequency: ContractFeeFrequency,
  on?: number,
): FeePeriod {
  return {
    periodStart: start,
    periodEnd: shiftDate(shiftMonths(start, FEE_MONTHS[frequency], on), -1),
  };
}

/**
 * The periods still to bill from `next`, up to `count`, that start on or
 * before the contract's last day (no end: always `count`).
 */
export function plannedPeriods(
  next: string,
  frequency: ContractFeeFrequency,
  endsOn: string | null,
  count: number,
  on?: number,
): FeePeriod[] {
  const periods: FeePeriod[] = [];
  let start = next;
  while (periods.length < count && (endsOn === null || start <= endsOn)) {
    const period = feePeriod(start, frequency, on);
    periods.push(period);
    start = shiftDate(period.periodEnd, 1);
  }
  return periods;
}

/**
 * What the fee comes to over the contract, from its start to its end: one
 * fee per period that starts in it. Null for a contract without an end.
 */
export function contractValue(
  fee: string,
  frequency: ContractFeeFrequency,
  startsOn: string,
  endsOn: string | null,
): string | null {
  if (endsOn === null) return null;
  let periods = 0;
  let start = startsOn;
  // A thousand years of monthly fees is more than any contract runs.
  while (start <= endsOn && periods < 12_000) {
    periods += 1;
    start = shiftMonths(startsOn, periods * FEE_MONTHS[frequency]);
  }
  return roundDecimal(multiplyDecimal(fee, String(periods), 12), 6);
}

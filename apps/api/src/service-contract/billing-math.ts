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

/** `date` moved by whole months, kept within the target month. */
export function shiftMonths(date: string, months: number): string {
  const [year, month, day] = date.split("-").map(Number) as [
    number,
    number,
    number,
  ];
  const index = year * 12 + (month - 1) + months;
  const targetYear = Math.floor(index / 12);
  const targetMonth = index - targetYear * 12;
  const last = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  const pad = (value: number, width = 2) => String(value).padStart(width, "0");
  return `${pad(targetYear, 4)}-${pad(targetMonth + 1)}-${pad(Math.min(day, last))}`;
}

export type FeePeriod = { periodStart: string; periodEnd: string };

/** The period that starts on `start`. */
export function feePeriod(
  start: string,
  frequency: ContractFeeFrequency,
): FeePeriod {
  return {
    periodStart: start,
    periodEnd: shiftDate(shiftMonths(start, FEE_MONTHS[frequency]), -1),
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
): FeePeriod[] {
  const periods: FeePeriod[] = [];
  let start = next;
  while (periods.length < count && (endsOn === null || start <= endsOn)) {
    const period = feePeriod(start, frequency);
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
    start = shiftDate(feePeriod(start, frequency).periodEnd, 1);
  }
  return roundDecimal(multiplyDecimal(fee, String(periods), 12), 6);
}

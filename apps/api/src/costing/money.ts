// Pure costing rules, kept free of the database so they are unit tested on
// their own. Money is always an integer count of the currency's minor unit.

export const COST_RATE_KINDS = [
  "labour",
  "machine",
  "overhead",
  "bill",
] as const;
export type CostRateKind = (typeof COST_RATE_KINDS)[number];

export const RATE_SUBJECT_TYPES = [
  "default",
  "member",
  "role",
  "work_center",
] as const;
export type RateSubjectType = (typeof RATE_SUBJECT_TYPES)[number];

export const COST_KINDS = ["labour", "expense", "material"] as const;
export type CostKind = (typeof COST_KINDS)[number];

export const BUDGET_KINDS = ["total", "labour", "expense", "material"] as const;
export type BudgetKind = (typeof BUDGET_KINDS)[number];

/** The largest hourly rate accepted, in minor units (10 million major units). */
export const MAX_RATE_MINOR = 1_000_000_000;
/** The largest single expense, in minor units. */
export const MAX_EXPENSE_MINOR = 100_000_000_000;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Whether `value` is a real calendar date written `YYYY-MM-DD`. */
export function isIsoDate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number) as [
    number,
    number,
    number,
  ];
  const probe = new Date(Date.UTC(year, month - 1, day));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}

/**
 * The cost of `seconds` of work at `rateMinor` per hour, rounded half away
 * from zero to a whole minor unit. Integer in, integer out, so a ledger
 * total always equals the sum of its rows (no tolerance needed).
 */
export function amountForSeconds(seconds: number, rateMinor: number): number {
  if (seconds <= 0 || rateMinor <= 0) return 0;
  return Math.round((seconds * rateMinor) / 3600);
}

export type DatedRate = {
  id: string;
  rateMinor: number;
  validFrom: string;
  validTo: string | null;
};

/** Whether the rate is in force on `date` (all dates `YYYY-MM-DD`). */
export function rateCovers(rate: DatedRate, date: string): boolean {
  return (
    rate.validFrom <= date && (rate.validTo === null || rate.validTo >= date)
  );
}

/** Whether two date ranges share a day; a null end is open-ended. */
export function rangesOverlap(
  a: { validFrom: string; validTo: string | null },
  b: { validFrom: string; validTo: string | null },
): boolean {
  const aEndsBeforeB = a.validTo !== null && a.validTo < b.validFrom;
  const bEndsBeforeA = b.validTo !== null && b.validTo < a.validFrom;
  return !aEndsBeforeB && !bEndsBeforeA;
}

/** The rate in force on `date`; the latest start wins if several are. */
export function rateOn<T extends DatedRate>(
  rates: readonly T[],
  date: string,
): T | null {
  let best: T | null = null;
  for (const rate of rates) {
    if (!rateCovers(rate, date)) continue;
    if (!best || rate.validFrom > best.validFrom) best = rate;
  }
  return best;
}

/**
 * The precedence for a person's labour or bill rate: their own member
 * rate, then a rate for one of their roles (in the order the role field
 * lists them), then the workspace default. Each step only counts when a
 * rate of that step is in force on the date.
 */
export function resolvePersonRate<T extends DatedRate>(
  date: string,
  sources: {
    member: readonly T[];
    roles: readonly (readonly T[])[];
    fallback: readonly T[];
  },
): T | null {
  const own = rateOn(sources.member, date);
  if (own) return own;
  for (const roleRates of sources.roles) {
    const rate = rateOn(roleRates, date);
    if (rate) return rate;
  }
  return rateOn(sources.fallback, date);
}

/** Role names held by a member ("a" or "a,b"), in stored order. */
export function memberRoles(role: string | null | undefined): string[] {
  if (!role) return [];
  return role
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);
}

export type LabourPosting = {
  projectId: string;
  taskId: string | null;
  userId: string | null;
  entryDate: string;
  seconds: number;
  /** Null: billable time with no cost rate that day ("No rate", cost 0). */
  rateMinor: number | null;
  rateId: string | null;
  amountMinor: number;
  billable: boolean;
  billRateMinor: number | null;
  billRateId: string | null;
  billAmountMinor: number | null;
};

/**
 * Whether a posted labour row already says what a fresh pricing would
 * post, so an edit that changes nothing costed (the description, say)
 * posts nothing.
 */
export function samePosting(
  posted: LabourPosting | null,
  next: LabourPosting | null,
): boolean {
  if (!posted || !next) return posted === next;
  return (
    posted.projectId === next.projectId &&
    posted.taskId === next.taskId &&
    posted.userId === next.userId &&
    posted.entryDate === next.entryDate &&
    posted.seconds === next.seconds &&
    posted.rateMinor === next.rateMinor &&
    posted.rateId === next.rateId &&
    posted.amountMinor === next.amountMinor &&
    posted.billable === next.billable &&
    posted.billRateMinor === next.billRateMinor &&
    posted.billRateId === next.billRateId &&
    posted.billAmountMinor === next.billAmountMinor
  );
}

/** Whether a cost dated `date` falls in the locked range. */
export function isLocked(date: string, lockDate: string | null): boolean {
  return lockDate !== null && date <= lockDate;
}

/** The decimals of an ISO 4217 currency (2 for USD, 0 for JPY). */
export function currencyDecimals(currency: string): number {
  try {
    return (
      new Intl.NumberFormat("en", {
        style: "currency",
        currency,
      }).resolvedOptions().maximumFractionDigits ?? 2
    );
  } catch {
    return 2;
  }
}

/** Whether the code is a currency the runtime knows. */
export function isKnownCurrency(code: string): boolean {
  if (!/^[A-Z]{3}$/.test(code)) return false;
  try {
    return Intl.supportedValuesOf("currency").includes(code);
  } catch {
    return true;
  }
}

/** Minor units as a major-unit number for a file (12345 -> 123.45). */
export function toMajor(minor: number, decimals: number): number {
  return minor / 10 ** decimals;
}

/** Days from one `YYYY-MM-DD` date to another, both included. */
export function daysInclusive(from: string, to: string): number {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  return Math.round((end - start) / 86_400_000) + 1;
}

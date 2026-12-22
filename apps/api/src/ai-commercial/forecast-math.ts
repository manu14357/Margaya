// A suggested weekly demand from past weekly sales, by arithmetic alone: no
// model, no database. Three plain methods are tried on the weeks already
// past, and the one that would have been closest is used. With too little
// history there is no suggestion rather than a poor one.

export type ForecastMethod =
  | "moving_average"
  | "exponential_smoothing"
  | "seasonal_naive";

const SEASON = 52;
/** Weeks since the first sale that a suggestion needs. */
export const MIN_HISTORY_WEEKS = 12;
/** Weeks with a sale among them. */
export const MIN_WEEKS_WITH_DEMAND = 4;
/** Weeks every method must have seen before its first test. */
const MIN_TRAIN = 8;
/** How many past weeks a method is tested on, at most. */
const TEST_WEEKS = 13;
/** With last year's season among them: a whole year, so no season is missed. */
const SEASON_TEST_WEEKS = SEASON;
/** Each test looks this many weeks ahead. */
const TEST_AHEAD = 4;
/** Weeks last year's season must be tested on before it may be chosen. */
const MIN_SEASON_TESTS = 8;
const WINDOWS = [4, 8, 13];
const ALPHAS = [0.1, 0.2, 0.3, 0.4, 0.5];

type Candidate = {
  method: ForecastMethod;
  /** Weeks averaged, or the smoothing factor; null for the seasonal one. */
  parameter: number | null;
  /** Demand of the week `ahead` weeks after the end of `past` (1 = next). */
  predict: (past: readonly number[], ahead: number) => number | null;
};

const mean = (values: readonly number[]) =>
  values.reduce((sum, value) => sum + value, 0) / values.length;

function smoothed(past: readonly number[], alpha: number) {
  let level = mean(past.slice(0, Math.min(4, past.length)));
  for (const value of past) level += alpha * (value - level);
  return level;
}

// In order of simplicity: the first of equally good ones wins.
const CANDIDATES: Candidate[] = [
  ...WINDOWS.map((window) => ({
    method: "moving_average" as const,
    parameter: window,
    predict: (past: readonly number[]) =>
      past.length > 0 ? mean(past.slice(-window)) : null,
  })),
  ...ALPHAS.map((alpha) => ({
    method: "exponential_smoothing" as const,
    parameter: alpha,
    predict: (past: readonly number[]) =>
      past.length > 0 ? smoothed(past, alpha) : null,
  })),
  {
    method: "seasonal_naive",
    parameter: null,
    predict: (past, ahead) => {
      const back = SEASON - ((ahead - 1) % SEASON);
      return past[past.length - back] ?? null;
    },
  },
];

const round = (value: number, digits: number) => Number(value.toFixed(digits));

/** How far off a method was on average; null when it can't be tested. */
function pastError(
  candidate: Candidate,
  history: readonly number[],
  tests: number,
): number | null {
  const errors: number[] = [];
  for (let at = history.length - tests; at < history.length; at++) {
    const past = history.slice(0, at);
    for (let ahead = 1; ahead <= TEST_AHEAD; ahead++) {
      const actual = history[at + ahead - 1];
      if (actual === undefined) break;
      const predicted = candidate.predict(past, ahead);
      if (predicted === null) return null;
      errors.push(Math.abs(predicted - actual));
    }
  }
  return errors.length > 0 ? mean(errors) : null;
}

/**
 * Whole units (or few decimals) without losing the total: 0.4 a week becomes
 * 0, 1, 0, 1, 0 and not five zeros.
 */
export function roundKeepingTotal(
  values: readonly number[],
  decimals: number,
): number[] {
  let exact = 0;
  let given = 0;
  return values.map((value) => {
    exact += value;
    const next = round(round(exact, decimals) - given, decimals);
    given = round(given + next, decimals);
    return Math.max(next, 0);
  });
}

export type MethodResult = {
  method: ForecastMethod;
  parameter: number | null;
  /** Average distance between forecast and sale, per week. */
  error: number;
};

export type DemandSuggestion =
  | {
      ok: false;
      reason: "too_little_history";
      historyWeeks: number;
      weeksWithDemand: number;
    }
  | {
      ok: true;
      historyWeeks: number;
      weeksWithDemand: number;
      method: ForecastMethod;
      parameter: number | null;
      error: number;
      /** Average sold per week over the weeks tested. */
      average: number;
      testedWeeks: number;
      /** The best of each method, the chosen one first. */
      methods: MethodResult[];
      /** One per week asked for. */
      values: number[];
    };

/**
 * `history` holds one number per full week, oldest first, 0 for a week
 * without sales. `skip` weeks after it are left out of `values` (a grid that
 * starts later).
 */
export function suggestDemand(input: {
  history: readonly number[];
  weeks: number;
  skip?: number;
  /** Decimals the item's unit allows. */
  decimals: number;
}): DemandSuggestion {
  const first = input.history.findIndex((value) => value > 0);
  const history = first < 0 ? [] : input.history.slice(first);
  const weeksWithDemand = history.filter((value) => value > 0).length;
  const seen = { historyWeeks: history.length, weeksWithDemand };
  if (
    history.length < MIN_HISTORY_WEEKS ||
    weeksWithDemand < MIN_WEEKS_WITH_DEMAND
  ) {
    return { ok: false, reason: "too_little_history", ...seen };
  }
  // Every method is tested on the same weeks, so the errors can be compared.
  const seasonal = history.length >= SEASON + MIN_SEASON_TESTS;
  const tests = seasonal
    ? Math.min(SEASON_TEST_WEEKS, history.length - SEASON)
    : Math.min(TEST_WEEKS, history.length - MIN_TRAIN);
  const tried = CANDIDATES.flatMap((candidate) => {
    const error = pastError(candidate, history, tests);
    return error === null ? [] : [{ candidate, error }];
  });
  const best = new Map<ForecastMethod, (typeof tried)[number]>();
  for (const one of tried) {
    const kept = best.get(one.candidate.method);
    // A hair's difference is noise: the simpler one stays.
    if (!kept || one.error < kept.error - 1e-9) {
      best.set(one.candidate.method, one);
    }
  }
  const ranked = [...best.values()].sort((a, b) =>
    Math.abs(a.error - b.error) < 1e-9 ? 0 : a.error - b.error,
  );
  const [chosen] = ranked;
  if (!chosen) return { ok: false, reason: "too_little_history", ...seen };
  const skip = input.skip ?? 0;
  const exact = Array.from({ length: input.weeks }, (_, index) =>
    Math.max(chosen.candidate.predict(history, skip + index + 1) ?? 0, 0),
  );
  const size = exact.length > 0 ? mean(exact) : 0;
  const decimals = Math.min(
    input.decimals,
    size >= 100 ? 0 : size >= 10 ? 1 : 2,
  );
  const said = (value: number) => round(value, value >= 10 ? 1 : 2);
  return {
    ok: true,
    ...seen,
    method: chosen.candidate.method,
    parameter: chosen.candidate.parameter,
    error: said(chosen.error),
    average: said(mean(history.slice(-tests))),
    testedWeeks: tests,
    methods: ranked.map(({ candidate, error }) => ({
      method: candidate.method,
      parameter: candidate.parameter,
      error: said(error),
    })),
    values: roundKeepingTotal(exact, decimals),
  };
}

// Pure statistics for the SPC charts: X-bar and R with lots as subgroups,
// individuals and moving range, and Cp/Cpk. Kept apart from the database so
// they are tested on their own.

/** d2, the mean of the range of n normal values in units of sigma. */
const D2: Record<number, number> = {
  2: 1.128,
  3: 1.693,
  4: 2.059,
  5: 2.326,
  6: 2.534,
  7: 2.704,
  8: 2.847,
  9: 2.97,
  10: 3.078,
};
/** D3 and D4: the range chart's lower and upper limit factors. */
const D3: Record<number, number> = {
  2: 0,
  3: 0,
  4: 0,
  5: 0,
  6: 0,
  7: 0.076,
  8: 0.136,
  9: 0.184,
  10: 0.223,
};
const D4: Record<number, number> = {
  2: 3.267,
  3: 2.574,
  4: 2.282,
  5: 2.114,
  6: 2.004,
  7: 1.924,
  8: 1.864,
  9: 1.816,
  10: 1.777,
};
const MAX_SUBGROUP = 10;
const SPLIT_SIZE = 5;
/** This many points in a row on one side of the centre is a signal. */
const RUN_LENGTH = 8;
/** Fewer readings than this make the limits and Cpk a first impression. */
export const ENOUGH_READINGS = 25;

export type SpcReading = {
  lotId: string;
  lotNumber: string;
  at: Date;
  value: number;
};

export type SpcSignal = "outside" | "run" | null;

export type SpcPoint = {
  lotId: string;
  lotNumber: string;
  at: Date;
  /** Readings behind the point. */
  size: number;
  /** The subgroup's mean, or the reading itself. */
  value: number;
  /** The subgroup's range, or the moving range; null on the first reading. */
  range: number | null;
  lower: number;
  upper: number;
  rangeLower: number;
  rangeUpper: number;
  signal: SpcSignal;
  rangeSignal: boolean;
};

export type SpcLimits = { lower: number | null; upper: number | null };

export type SpcAnalysis = {
  chart: "xbar_r" | "individuals";
  readings: number;
  enough: boolean;
  mean: number;
  /** The process spread from the ranges (within subgroups). */
  sigma: number;
  rangeMean: number;
  cp: number | null;
  cpk: number | null;
  points: SpcPoint[];
};

const mean = (values: readonly number[]) =>
  values.reduce((sum, value) => sum + value, 0) / values.length;
const rangeOf = (values: readonly number[]) =>
  Math.max(...values) - Math.min(...values);

/**
 * Cp and Cpk from the spread within subgroups. With one limit there is no
 * Cp, and Cpk looks at that side only; with no limits or no spread, neither.
 */
export function capability(
  center: number,
  sigma: number,
  limits: SpcLimits,
): { cp: number | null; cpk: number | null } {
  if (!(sigma > 0)) return { cp: null, cpk: null };
  const { lower, upper } = limits;
  const sides = [
    ...(upper === null ? [] : [(upper - center) / (3 * sigma)]),
    ...(lower === null ? [] : [(center - lower) / (3 * sigma)]),
  ];
  return {
    cp: lower !== null && upper !== null ? (upper - lower) / (6 * sigma) : null,
    cpk: sides.length > 0 ? Math.min(...sides) : null,
  };
}

/** Marks points outside their limits, then runs on one side of the centre. */
export function signalsOf(
  points: readonly { value: number; lower: number; upper: number }[],
  center: number,
): SpcSignal[] {
  // Without any spread the limits close on the mean and rounding would show
  // as a signal.
  if (points.every(({ lower, upper }) => !(upper > lower))) {
    return points.map(() => null);
  }
  let side = 0;
  let length = 0;
  return points.map(({ value, lower, upper }) => {
    const now = Math.sign(value - center);
    length = now !== 0 && now === side ? length + 1 : now === 0 ? 0 : 1;
    side = now;
    if (value > upper || value < lower) return "outside";
    return length >= RUN_LENGTH ? "run" : null;
  });
}

/** Readings of one lot as subgroups of 2 to 10; larger lots split in fives. */
export function subgroups<T>(readings: readonly T[]): T[][] {
  if (readings.length <= MAX_SUBGROUP) return [[...readings]];
  const groups: T[][] = [];
  for (let at = 0; at < readings.length; at += SPLIT_SIZE) {
    groups.push(readings.slice(at, at + SPLIT_SIZE));
  }
  // A single leftover reading has no range of its own.
  const last = groups.at(-1);
  if (last && last.length < 2 && groups.length > 1) {
    groups.pop();
    groups.at(-1)?.push(...last);
  }
  return groups;
}

function individuals(readings: readonly SpcReading[], limits: SpcLimits) {
  const values = readings.map(({ value }) => value);
  const moving = values
    .slice(1)
    .map((value, index) => Math.abs(value - (values[index] as number)));
  const center = mean(values);
  const rangeMean = moving.length > 0 ? mean(moving) : 0;
  const sigma = rangeMean / (D2[2] as number);
  const lower = center - 3 * sigma;
  const upper = center + 3 * sigma;
  const rangeUpper = (D4[2] as number) * rangeMean;
  const signals = signalsOf(
    values.map((value) => ({ value, lower, upper })),
    center,
  );
  return {
    chart: "individuals" as const,
    mean: center,
    sigma,
    rangeMean,
    ...capability(center, sigma, limits),
    points: readings.map((reading, index): SpcPoint => {
      const range = index === 0 ? null : (moving[index - 1] ?? null);
      return {
        lotId: reading.lotId,
        lotNumber: reading.lotNumber,
        at: reading.at,
        size: 1,
        value: reading.value,
        range,
        lower,
        upper,
        rangeLower: 0,
        rangeUpper,
        signal: signals[index] ?? null,
        rangeSignal: range !== null && range > rangeUpper,
      };
    }),
  };
}

function xbarR(groups: readonly SpcReading[][], limits: SpcLimits) {
  const stats = groups.map((group) => {
    const values = group.map(({ value }) => value);
    return {
      first: group[0] as SpcReading,
      size: values.length,
      value: mean(values),
      range: rangeOf(values),
    };
  });
  // Subgroups may differ in size: each range estimates the spread through
  // its own d2, and each point gets limits for its own size.
  const total = stats.reduce((sum, { size }) => sum + size, 0);
  const center = stats.reduce((sum, s) => sum + s.value * s.size, 0) / total;
  const sigma = mean(stats.map((s) => s.range / (D2[s.size] as number)));
  const bounds = stats.map((s) => {
    const reach = (3 * sigma) / Math.sqrt(s.size);
    return { value: s.value, lower: center - reach, upper: center + reach };
  });
  const signals = signalsOf(bounds, center);
  return {
    chart: "xbar_r" as const,
    mean: center,
    sigma,
    rangeMean: mean(stats.map(({ range }) => range)),
    ...capability(center, sigma, limits),
    points: stats.map((s, index): SpcPoint => {
      const expected = sigma * (D2[s.size] as number);
      const rangeLower = (D3[s.size] as number) * expected;
      const rangeUpper = (D4[s.size] as number) * expected;
      return {
        lotId: s.first.lotId,
        lotNumber: s.first.lotNumber,
        at: s.first.at,
        size: s.size,
        value: s.value,
        range: s.range,
        lower: bounds[index]?.lower ?? center,
        upper: bounds[index]?.upper ?? center,
        rangeLower,
        rangeUpper,
        signal: signals[index] ?? null,
        rangeSignal: s.range > rangeUpper || s.range < rangeLower,
      };
    }),
  };
}

/**
 * The chart for readings in time order. Lots with two or more readings are
 * the subgroups of an X-bar and R chart; when most lots have one reading,
 * every reading is a point of an individuals chart. Null below two readings.
 */
export function analyse(
  readings: readonly SpcReading[],
  limits: SpcLimits,
): SpcAnalysis | null {
  if (readings.length < 2) return null;
  const lots = new Map<string, SpcReading[]>();
  for (const reading of readings) {
    const list = lots.get(reading.lotId);
    if (list) list.push(reading);
    else lots.set(reading.lotId, [reading]);
  }
  const groups = [...lots.values()]
    .flatMap((list) => subgroups(list))
    .filter((group) => group.length >= 2);
  const single = [...lots.values()].filter((list) => list.length === 1).length;
  const useGroups = groups.length >= 2 && single <= lots.size / 2;
  const used = useGroups ? groups.flat().length : readings.length;
  return {
    ...(useGroups ? xbarR(groups, limits) : individuals(readings, limits)),
    readings: used,
    enough: used >= ENOUGH_READINGS,
  };
}

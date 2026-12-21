// Pure maths of the reliability figures: MTBF and OEE. The loaders in oee.ts
// read the rows; nothing here touches the database.

export type Interval = { start: number; end: number };

/** Sorted, merged copies of the intervals: overlaps count once. */
export function mergeIntervals(intervals: readonly Interval[]): Interval[] {
  const sorted = intervals
    .filter((interval) => interval.end > interval.start)
    .map((interval) => ({ ...interval }))
    .sort((a, b) => a.start - b.start);
  const out: Interval[] = [];
  for (const interval of sorted) {
    const last = out.at(-1);
    if (last && interval.start <= last.end) {
      last.end = Math.max(last.end, interval.end);
    } else {
      out.push(interval);
    }
  }
  return out;
}

/** Milliseconds of `intervals` that fall inside `windows` (both may overlap). */
export function overlapMs(
  intervals: readonly Interval[],
  windows: readonly Interval[],
): number {
  const a = mergeIntervals(intervals);
  const b = mergeIntervals(windows);
  let total = 0;
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const left = a[i] as Interval;
    const right = b[j] as Interval;
    const start = Math.max(left.start, right.start);
    const end = Math.min(left.end, right.end);
    if (end > start) total += end - start;
    if (left.end < right.end) i += 1;
    else j += 1;
  }
  return total;
}

/** What is left of `intervals` outside `minus`, merged. */
export function subtractIntervals(
  intervals: readonly Interval[],
  minus: readonly Interval[],
): Interval[] {
  const cuts = mergeIntervals(minus);
  const out: Interval[] = [];
  let first = 0;
  for (const { start, end } of mergeIntervals(intervals)) {
    while ((cuts[first]?.end ?? Number.POSITIVE_INFINITY) <= start) first += 1;
    let at = start;
    for (let index = first; index < cuts.length; index += 1) {
      const cut = cuts[index] as Interval;
      if (cut.start >= end) break;
      if (cut.start > at) out.push({ start: at, end: cut.start });
      at = Math.max(at, cut.end);
    }
    if (at < end) out.push({ start: at, end });
  }
  return out;
}

/**
 * Milliseconds of merged, sorted intervals inside [from, to). Looks up where
 * the span starts, so many short spans over a long period stay cheap.
 */
export function coveredIn(
  merged: readonly Interval[],
  from: number,
  to: number,
): number {
  let low = 0;
  let high = merged.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((merged[middle] as Interval).end <= from) low = middle + 1;
    else high = middle;
  }
  let total = 0;
  for (let index = low; index < merged.length; index += 1) {
    const { start, end } = merged[index] as Interval;
    if (start >= to) break;
    total += Math.min(end, to) - Math.max(start, from);
  }
  return total;
}

/** Milliseconds the intervals cover, overlaps once. */
export function coveredMs(intervals: readonly Interval[]): number {
  return mergeIntervals(intervals).reduce(
    (sum, interval) => sum + interval.end - interval.start,
    0,
  );
}

/** The intervals cut to [from, to). */
export function clip(
  intervals: readonly Interval[],
  from: number,
  to: number,
): Interval[] {
  return intervals.flatMap(({ start, end }) => {
    const s = Math.max(start, from);
    const e = Math.min(end, to);
    return e > s ? [{ start: s, end: e }] : [];
  });
}

const round1 = (value: number) => Math.round(value * 10) / 10;
const ratio = (value: number) => Math.round(value * 1000) / 1000;

/**
 * Mean time between failures in minutes: operating time over the failures
 * in it. Null without a failure (no figure, not infinity).
 */
export function meanTimeBetweenFailures(
  operatingMinutes: number,
  failures: number,
): number | null {
  if (failures <= 0 || operatingMinutes < 0) return null;
  return round1(operatingMinutes / failures);
}

export type OeeInput = {
  /** Working minutes of the period by the work center's calendar. */
  plannedMinutes: number;
  /** Of those, the minutes it ran. */
  runningMinutes: number;
  /**
   * Every minute it ran, outside working hours too: the pieces of the period
   * were made in these.
   */
  producingMinutes: number;
  /**
   * Minutes the reported pieces should have taken at the operations' run
   * time per piece; null when nothing tells (Production off).
   */
  idealMinutes: number | null;
  good: number | null;
  scrap: number | null;
};

export type OeeResult = {
  /** 0 to 1, or null when the part can't be worked out. */
  availability: number | null;
  performance: number | null;
  quality: number | null;
  oee: number | null;
  /** The pieces took less than their run time: performance shown as 100%. */
  performanceCapped: boolean;
};

/**
 * OEE as availability × performance × quality. A part that can't be worked
 * out is null, and so is the product: a guess would look like a measure.
 * Performance above 100% means the run times are too long; it is shown as
 * 100% with a flag rather than inflating OEE.
 */
export function oeeOf(input: OeeInput): OeeResult {
  const availability =
    input.plannedMinutes > 0
      ? ratio(
          Math.min(1, Math.max(0, input.runningMinutes / input.plannedMinutes)),
        )
      : null;
  let performance: number | null = null;
  let performanceCapped = false;
  if (
    input.idealMinutes !== null &&
    input.idealMinutes > 0 &&
    input.producingMinutes > 0
  ) {
    const raw = input.idealMinutes / input.producingMinutes;
    performanceCapped = raw > 1;
    performance = ratio(Math.min(1, raw));
  }
  const good = input.good ?? 0;
  const scrap = input.scrap ?? 0;
  const total = good + scrap;
  const quality =
    input.good !== null && total > 0
      ? ratio(Math.min(1, Math.max(0, good / total)))
      : null;
  const oee =
    availability !== null && performance !== null && quality !== null
      ? ratio(availability * performance * quality)
      : null;
  return { availability, performance, quality, oee, performanceCapped };
}

/** Sums of several work centers' inputs, for the line "All work centers". */
export function sumOeeInputs(inputs: readonly OeeInput[]): OeeInput {
  const known = <K extends "idealMinutes" | "good" | "scrap">(key: K) => {
    const values = inputs.map((input) => input[key]);
    return values.every((value) => value === null)
      ? null
      : values.reduce<number>((sum, value) => sum + (value ?? 0), 0);
  };
  return {
    plannedMinutes: inputs.reduce(
      (sum, input) => sum + input.plannedMinutes,
      0,
    ),
    runningMinutes: inputs.reduce(
      (sum, input) => sum + input.runningMinutes,
      0,
    ),
    producingMinutes: inputs.reduce(
      (sum, input) => sum + input.producingMinutes,
      0,
    ),
    idealMinutes: known("idealMinutes"),
    good: known("good"),
    scrap: known("scrap"),
  };
}

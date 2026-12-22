// Tolerances a drawing leaves to a standard, looked up in small tables: ISO
// 286 fits (12 H7) and ISO 2768-1 general tolerances. Millimetres only. What
// the tables do not hold answers null, and the limits stay empty.

type Deviation = { lower: number; upper: number };

/** Upper end of each nominal size range of ISO 286, up to 500 mm. */
const FIT_RANGES = [
  3, 6, 10, 18, 30, 50, 80, 120, 180, 250, 315, 400, 500,
] as const;

/** Tolerance grade widths in micrometres, one per size range. */
const GRADES: Record<number, readonly number[]> = {
  5: [4, 5, 6, 8, 9, 11, 13, 15, 18, 20, 23, 25, 27],
  6: [6, 8, 9, 11, 13, 16, 19, 22, 25, 29, 32, 36, 40],
  7: [10, 12, 15, 18, 21, 25, 30, 35, 40, 46, 52, 57, 63],
  8: [14, 18, 22, 27, 33, 39, 46, 54, 63, 72, 81, 89, 97],
  9: [25, 30, 36, 43, 52, 62, 74, 87, 100, 115, 130, 140, 155],
  10: [40, 48, 58, 70, 84, 100, 120, 140, 160, 185, 210, 230, 250],
  11: [60, 75, 90, 110, 130, 160, 190, 220, 250, 290, 320, 360, 400],
  12: [100, 120, 150, 180, 210, 250, 300, 350, 400, 460, 520, 570, 630],
  13: [140, 180, 220, 270, 330, 390, 460, 540, 630, 720, 810, 890, 970],
  14: [250, 300, 360, 430, 520, 620, 740, 870, 1000, 1150, 1300, 1400, 1550],
};

/** How far below nominal the shaft starts (its upper deviation, negated). */
const CLEARANCE: Record<string, readonly number[]> = {
  d: [20, 30, 40, 50, 65, 80, 100, 120, 145, 170, 190, 210, 230],
  e: [14, 20, 25, 32, 40, 50, 60, 72, 85, 100, 110, 125, 135],
  f: [6, 10, 13, 16, 20, 25, 30, 36, 43, 50, 56, 62, 68],
  g: [2, 4, 5, 6, 7, 9, 10, 12, 14, 15, 17, 18, 20],
  h: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
};

/** How far above nominal the shaft starts (its lower deviation). */
const INTERFERENCE: Record<string, readonly number[]> = {
  k: [0, 1, 1, 1, 2, 2, 2, 3, 3, 4, 4, 4, 5],
  m: [2, 4, 6, 7, 8, 9, 11, 13, 15, 17, 20, 21, 23],
  n: [4, 8, 10, 12, 15, 17, 20, 23, 27, 31, 34, 37, 40],
  p: [6, 12, 15, 18, 22, 26, 32, 37, 43, 50, 56, 62, 68],
};

/** Upper deviation of the common tight holes, grade 7 only. */
const TIGHT_HOLES_7: Record<string, readonly number[]> = {
  K: [0, 3, 5, 6, 6, 7, 9, 10, 12, 13, 16, 17, 18],
  M: [-2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  N: [-4, -4, -4, -5, -7, -8, -9, -10, -12, -14, -14, -16, -17],
  P: [-6, -8, -9, -11, -14, -17, -21, -24, -28, -33, -36, -41, -45],
};

const mm = (micrometres: number) => micrometres / 1000;

/**
 * The deviations of an ISO 286 tolerance class ("H7", "g6") for a size in
 * millimetres. Upper-case letters are holes, lower-case shafts. Null for a
 * class or a size outside the tables.
 */
export function fitDeviation(size: number, code: string): Deviation | null {
  const match = /^(JS|js|[A-Za-z])(\d{1,2})$/.exec(code);
  if (!match || !(size > 0)) return null;
  const letter = match[1] as string;
  const grade = Number(match[2]);
  const at = FIT_RANGES.findIndex((end) => size <= end);
  const width = GRADES[grade]?.[at];
  if (at < 0 || width === undefined) return null;
  if (letter === "JS" || letter === "js") {
    return { lower: -mm(width / 2), upper: mm(width / 2) };
  }
  const lower = letter.toLowerCase();
  const isHole = letter !== lower;
  const clearance = CLEARANCE[lower]?.[at];
  if (clearance !== undefined) {
    return isHole
      ? { lower: mm(clearance), upper: mm(clearance + width) }
      : { lower: -mm(clearance + width) + 0, upper: -mm(clearance) + 0 };
  }
  if (isHole) {
    const top = grade === 7 ? TIGHT_HOLES_7[letter]?.[at] : undefined;
    return top === undefined
      ? null
      : { lower: mm(top - width), upper: mm(top) };
  }
  const start = INTERFERENCE[lower]?.[at];
  if (start === undefined) return null;
  // k starts at zero above grade 7.
  const from = lower === "k" && grade > 7 ? 0 : start;
  return { lower: mm(from), upper: mm(from + width) };
}

export const TOLERANCE_CLASSES = ["f", "m", "c", "v"] as const;
/** ISO 2768-1: fine, medium, coarse, very coarse. */
export type ToleranceClass = (typeof TOLERANCE_CLASSES)[number];

const LINEAR_RANGES = [3, 6, 30, 120, 400, 1000, 2000, 4000] as const;
const LINEAR: Record<ToleranceClass, readonly (number | null)[]> = {
  f: [0.05, 0.05, 0.1, 0.15, 0.2, 0.3, 0.5, null],
  m: [0.1, 0.1, 0.2, 0.3, 0.5, 0.8, 1.2, 2],
  c: [0.2, 0.3, 0.5, 0.8, 1.2, 2, 3, 4],
  v: [null, 0.5, 1, 1.5, 2.5, 4, 6, 8],
};
/** Outside radii and chamfer heights: up to 3, up to 6, larger. */
const EDGES: Record<ToleranceClass, readonly [number, number, number]> = {
  f: [0.2, 0.5, 1],
  m: [0.2, 0.5, 1],
  c: [0.4, 1, 2],
  v: [0.4, 1, 2],
};

/**
 * The plus and minus a size without its own tolerance gets from the
 * drawing's class. Sizes below 0.5 mm need their own tolerance; angles depend
 * on the length of their shorter side, which a text does not give.
 */
export function generalTolerance(
  size: number,
  toleranceClass: ToleranceClass,
  feature: "linear" | "edge",
): number | null {
  if (!(size >= 0.5)) return null;
  if (feature === "edge") {
    const row = EDGES[toleranceClass];
    return size <= 3 ? row[0] : size <= 6 ? row[1] : row[2];
  }
  const at = LINEAR_RANGES.findIndex((end) => size <= end);
  return at < 0 ? null : (LINEAR[toleranceClass][at] ?? null);
}

/** The class a note names ("ISO 2768-mK", "DIN ISO 2768 - f"), or null. */
export function toleranceClassIn(text: string): ToleranceClass | null {
  const match =
    /\bISO\s*2768(?:\s*-\s*1)?\s*[-–:]?\s*([fmcv])[HKLhkl]?\b/i.exec(text);
  const found = match?.[1]?.toLowerCase();
  return TOLERANCE_CLASSES.find((value) => value === found) ?? null;
}

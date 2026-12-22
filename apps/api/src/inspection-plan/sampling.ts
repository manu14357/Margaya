// Single sampling by attributes, as in the public ISO 2859-1 / ANSI Z1.4
// tables: a code letter from the lot size and inspection level, a sample size
// from the letter, and accept (Ac) and reject (Re) numbers from the letter,
// the AQL and the severity (normal, tightened, reduced). The tables are
// written here from the standard's structure: each plan sits on a diagonal,
// so one letter further down is the same plan at the next smaller AQL.
// Reduced inspection uses Re = Ac + 1, as the 2003 edition of Z1.4 does.

export const AQL_LEVELS = ["S1", "S2", "S3", "S4", "I", "II", "III"] as const;
export type AqlLevel = (typeof AQL_LEVELS)[number];

/** The AQL values offered (percent nonconforming). */
export const AQL_VALUES = [
  0.065, 0.1, 0.15, 0.25, 0.4, 0.65, 1, 1.5, 2.5, 4, 6.5, 10,
] as const;

export type Severity = "normal" | "tightened" | "reduced";

const LETTERS = [
  "A",
  "B",
  "C",
  "D",
  "E",
  "F",
  "G",
  "H",
  "J",
  "K",
  "L",
  "M",
  "N",
  "P",
  "Q",
  "R",
] as const;
export type CodeLetter = (typeof LETTERS)[number];

const SAMPLE_SIZES = [
  2, 3, 5, 8, 13, 20, 32, 50, 80, 125, 200, 315, 500, 800, 1250, 2000,
];
// Reduced inspection has its own, about 40% of the normal ones.
const REDUCED_SAMPLE_SIZES = [
  2, 2, 2, 3, 5, 8, 13, 20, 32, 50, 80, 125, 200, 315, 500, 800,
];

// Upper lot-size bound of each band, and the letter per level (S1, S2, S3,
// S4, I, II, III) for that band.
const LOT_BANDS: readonly [number, string][] = [
  [8, "AAAAAAB"],
  [15, "AAAAABC"],
  [25, "AABBBCD"],
  [50, "ABBCCDE"],
  [90, "BBCCCEF"],
  [150, "BBCDDFG"],
  [280, "BCDEEGH"],
  [500, "BCDEFHJ"],
  [1200, "CCEFGJK"],
  [3200, "CDEGHKL"],
  [10000, "CDFGJLM"],
  [35000, "CDFHKMN"],
  [150000, "DEGJLNP"],
  [500000, "DEGJMPQ"],
  [Number.POSITIVE_INFINITY, "DEHKNQR"],
];

// The full AQL series of the master tables, so the diagonal can be walked.
const AQL_SERIES = [
  0.01, 0.015, 0.025, 0.04, 0.065, 0.1, 0.15, 0.25, 0.4, 0.65, 1, 1.5, 2.5, 4,
  6.5, 10, 15, 25, 40, 65, 100,
];

/** The code letter for a lot size at an inspection level. */
export function codeLetter(lotSize: number, level: AqlLevel): CodeLetter {
  const size = Math.max(2, Math.ceil(lotSize));
  const band = LOT_BANDS.find(([upper]) => size <= upper) ?? LOT_BANDS[0];
  const letter = band?.[1][AQL_LEVELS.indexOf(level)] ?? "A";
  return letter as CodeLetter;
}

function aqlIndex(aql: number): number {
  const index = AQL_SERIES.findIndex((value) => Math.abs(value - aql) < 1e-9);
  if (index < 0) throw new RangeError(`Unknown AQL ${aql}`);
  return index;
}

const NORMAL_STEPS = [1, 2, 3, 5, 7, 10, 14, 21];
const TIGHTENED_STEPS = [1, 2, 3, 5, 8, 12, 18];
const REDUCED_STEPS = [0, 1, 1, 2, 3, 5, 7, 10];

type Cell = { ac: number } | "up" | "down";

// Position along a row, counted from the row's 0/1 plan. Normal: 0/1, then
// an arrow up, an arrow down, then 1/2, 2/3, 3/4, 5/6, 7/8, 10/11, 14/15,
// 21/22, then arrows up. Tightened sits two AQL steps further right and has
// no up arrow next to its 0/1 plan. Reduced sits where normal does, with its
// own accept numbers.
function plainCell(
  steps: readonly number[],
  letter: number,
  aql: number,
): Cell {
  const offset = aql - (14 - letter);
  if (offset < 0) return "down";
  if (offset === 0) return { ac: 0 };
  if (offset === 1) return "up";
  if (offset === 2) return "down";
  const step = steps[offset - 3];
  return step === undefined ? "up" : { ac: step };
}

const normalCell = (letter: number, aql: number) =>
  plainCell(NORMAL_STEPS, letter, aql);
const reducedCell = (letter: number, aql: number) =>
  plainCell(REDUCED_STEPS, letter, aql);

function tightenedCell(letter: number, aql: number): Cell {
  const offset = aql - (16 - letter);
  if (offset < 0) return "down";
  if (offset === 0) return { ac: 0 };
  if (offset === 1) return "down";
  const step = TIGHTENED_STEPS[offset - 2];
  return step === undefined ? "up" : { ac: step };
}

/** Follows the arrows from a letter to the plan the table points at. */
function resolve(
  letter: number,
  aql: number,
  cell: (letter: number, aql: number) => Cell,
): { letter: number; ac: number } {
  let at = letter;
  let came: "up" | "down" | null = null;
  for (let guard = 0; guard < LETTERS.length * 2; guard++) {
    const found = cell(at, aql);
    if (typeof found === "object") return { letter: at, ac: found.ac };
    // An arrow off the table, or one that turns back, goes the other way.
    let move = found;
    if (move === "up" && (at === 0 || came === "down")) move = "down";
    if (move === "down" && at === LETTERS.length - 1) move = "up";
    came = move;
    at += move === "up" ? -1 : 1;
  }
  return { letter, ac: 0 };
}

export type SamplingPlan = {
  codeLetter: CodeLetter | null;
  sampleSize: number;
  accept: number;
  reject: number;
};

/**
 * The AQL plan for a lot. When the sample would be as big as the lot, the
 * whole lot is inspected with the same accept number.
 */
export function aqlPlan(input: {
  lotSize: number;
  level: AqlLevel;
  aql: number;
  severity: Severity;
}): SamplingPlan {
  const letter = LETTERS.indexOf(codeLetter(input.lotSize, input.level));
  const aql = aqlIndex(input.aql);
  let found: { letter: number; ac: number };
  if (input.severity === "tightened") {
    found = resolve(letter, aql, tightenedCell);
  } else if (input.severity === "reduced") {
    found = resolve(letter, aql, reducedCell);
  } else {
    found = resolve(letter, aql, normalCell);
  }
  const sizes =
    input.severity === "reduced" ? REDUCED_SAMPLE_SIZES : SAMPLE_SIZES;
  const size = sizes[found.letter] ?? 2;
  const lot = Math.max(1, Math.floor(input.lotSize));
  return {
    codeLetter: LETTERS[letter] ?? "A",
    sampleSize: Math.min(size, lot),
    accept: found.ac,
    reject: found.ac + 1,
  };
}

export type SamplingRule =
  | { rule: "all" }
  | { rule: "first_n"; count: number }
  | { rule: "percent"; percent: number }
  | { rule: "aql"; level: AqlLevel; aql: number };

/**
 * The sample size and accept/reject numbers for a lot. Every rule but AQL
 * accepts on zero failures and rejects on one.
 */
export function samplePlan(
  rule: SamplingRule,
  lotSize: number,
  severity: Severity = "normal",
): SamplingPlan & { severity: Severity | null } {
  const lot = Math.max(1, Math.ceil(lotSize));
  switch (rule.rule) {
    case "all":
      return zeroDefect(lot, null);
    case "first_n":
      return zeroDefect(Math.min(lot, Math.max(1, rule.count)), null);
    case "percent":
      return zeroDefect(
        Math.min(lot, Math.max(1, Math.ceil((lot * rule.percent) / 100))),
        null,
      );
    case "aql":
      return {
        ...aqlPlan({ lotSize, level: rule.level, aql: rule.aql, severity }),
        severity,
      };
  }
}

function zeroDefect(size: number, severity: Severity | null) {
  return {
    codeLetter: null,
    sampleSize: size,
    accept: 0,
    reject: 1,
    severity,
  };
}

/**
 * Where the switching rules stand after a run of decided lots, oldest first
 * (normal to start with):
 * - normal to tightened when 2 of the last 5 lots (at most) were rejected;
 * - tightened to normal after 5 accepted lots in a row;
 * - normal to reduced after 10 accepted lots in a row, when allowed;
 * - reduced to normal on a rejected lot.
 */
export function switchingSeverity(
  history: readonly ("accepted" | "rejected")[],
  allowReduced: boolean,
): Severity {
  let severity: Severity = "normal";
  // Results since the severity last changed.
  let run: ("accepted" | "rejected")[] = [];
  for (const result of history) {
    run.push(result);
    if (severity === "normal") {
      const lastFive = run.slice(-5);
      if (lastFive.filter((value) => value === "rejected").length >= 2) {
        severity = "tightened";
        run = [];
      } else if (
        allowReduced &&
        run.length >= 10 &&
        run.slice(-10).every((value) => value === "accepted")
      ) {
        severity = "reduced";
        run = [];
      }
    } else if (severity === "tightened") {
      if (result === "rejected") {
        run = [];
      } else if (run.length >= 5) {
        severity = "normal";
        run = [];
      }
    } else if (result === "rejected") {
      severity = "normal";
      run = [];
    }
  }
  return severity;
}

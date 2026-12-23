// Gauge R&R (measurement system analysis) for a crossed study: every
// operator measures every part the same number of times. Two methods:
//
// - average and range: the classic hand method, with the published K1, K2
//   and K3 constants, so 2 or 3 operators, 2 or 3 trials and 2 to 10 parts;
// - ANOVA: a two-way analysis of variance (parts x operators, with their
//   interaction), any size from 2 x 2 x 2 up.
//
// Every figure is a standard deviation (one sigma). "% of tolerance" uses
// six of them: 100 x 6 x sigma / tolerance. Pure functions only.

export const MSA_METHODS = ["average_range", "anova"] as const;
export type MsaMethod = (typeof MSA_METHODS)[number];

export const MSA_VERDICTS = ["acceptable", "marginal", "unacceptable"] as const;
export type MsaVerdict = (typeof MSA_VERDICTS)[number];

/** readings[operator][part][trial]; null is a reading not taken yet. */
export type MsaReadings = (number | null)[][][];

/** Interaction is pooled into repeatability when its p-value is above this. */
export const INTERACTION_ALPHA = 0.05;

// The published one-sigma constants: K1 by trials, K2 by operators, K3 by
// parts. Two operators or parts: 1/sqrt(2), which the table rounds to 0.7071.
const K1: Record<number, number> = { 2: 0.8862, 3: 0.5908 };
const K2: Record<number, number> = { 2: Math.SQRT1_2, 3: 0.5231 };
const K3: Record<number, number> = {
  2: Math.SQRT1_2,
  3: 0.5231,
  4: 0.4467,
  5: 0.403,
  6: 0.3742,
  7: 0.3534,
  8: 0.3375,
  9: 0.3249,
  10: 0.3146,
};

export const AVERAGE_RANGE_LIMITS = {
  operators: [2, 3],
  trials: [2, 3],
  parts: [2, 10],
} as const;

export type MsaShape = { operators: number; parts: number; trials: number };

export type MsaComponents = {
  repeatability: number;
  reproducibility: number;
  /** ANOVA only, and 0 once pooled; part of reproducibility. */
  interaction: number | null;
  grr: number;
  partVariation: number;
  totalVariation: number;
};

type Shares = {
  repeatability: number | null;
  reproducibility: number | null;
  interaction: number | null;
  grr: number | null;
  partVariation: number | null;
};

export type AnovaRow = {
  source: "parts" | "operators" | "interaction" | "repeatability" | "total";
  df: number;
  ss: number;
  ms: number | null;
  f: number | null;
  p: number | null;
};

export type MsaResult = {
  method: MsaMethod;
  /** Standard deviations. */
  sd: MsaComponents;
  /** 100 x sd / total variation. */
  percentOfStudy: Shares;
  /** 100 x 6 sd / tolerance; null without a tolerance. */
  percentOfTolerance: Shares | null;
  /** 100 x variance / total variance. */
  contribution: Shares;
  /** Number of distinct categories: floor(1.41 x PV / GRR); null when GRR is 0. */
  ndc: number | null;
  /** The %GRR the verdict is read from: of the tolerance when given. */
  basis: "tolerance" | "study";
  grrPercent: number | null;
  verdict: MsaVerdict | null;
  operators: { average: number; averageRange: number }[];
  parts: { average: number }[];
  anova: { rows: AnovaRow[]; interactionPooled: boolean } | null;
};

export class MsaError extends Error {
  constructor(
    readonly code:
      | "SHAPE"
      | "INCOMPLETE"
      | "AVERAGE_RANGE_SIZE"
      | "NOT_FINITE"
      | "TOLERANCE",
    message: string,
  ) {
    super(message);
  }
}

/** Throws unless readings is operators x parts x trials. */
export function assertShape(readings: MsaReadings, shape: MsaShape) {
  if (shape.operators < 2 || shape.parts < 2 || shape.trials < 2) {
    throw new MsaError(
      "SHAPE",
      "A study needs at least 2 operators, 2 parts and 2 trials.",
    );
  }
  const ok =
    readings.length === shape.operators &&
    readings.every(
      (operator) =>
        operator.length === shape.parts &&
        operator.every((part) => part.length === shape.trials),
    );
  if (!ok) {
    throw new MsaError(
      "SHAPE",
      `Readings must be ${shape.operators} operators x ${shape.parts} parts x ${shape.trials} trials.`,
    );
  }
}

export function isComplete(readings: MsaReadings) {
  return readings.every((operator) =>
    operator.every((part) => part.every((value) => value !== null)),
  );
}

/** How many readings are filled in, of how many. */
export function filledCount(readings: MsaReadings) {
  let filled = 0;
  let total = 0;
  for (const operator of readings) {
    for (const part of operator) {
      for (const value of part) {
        total += 1;
        if (value !== null) filled += 1;
      }
    }
  }
  return { filled, total };
}

export function averageRangeFits(shape: MsaShape) {
  const { operators, trials, parts } = AVERAGE_RANGE_LIMITS;
  return (
    shape.operators >= operators[0] &&
    shape.operators <= operators[1] &&
    shape.trials >= trials[0] &&
    shape.trials <= trials[1] &&
    shape.parts >= parts[0] &&
    shape.parts <= parts[1]
  );
}

const mean = (values: readonly number[]) =>
  values.reduce((sum, value) => sum + value, 0) / values.length;
const range = (values: readonly number[]) =>
  Math.max(...values) - Math.min(...values);

function complete(readings: MsaReadings): number[][][] {
  if (!isComplete(readings)) {
    throw new MsaError("INCOMPLETE", "Some readings are still missing.");
  }
  const values = readings as number[][][];
  if (values.some((o) => o.some((p) => p.some((v) => !Number.isFinite(v))))) {
    throw new MsaError("NOT_FINITE", "Readings must be finite numbers.");
  }
  return values;
}

function summaries(values: number[][][]) {
  const operators = values.map((operator) => ({
    average: mean(operator.flat()),
    averageRange: mean(operator.map((part) => range(part))),
  }));
  const partCount = values[0]?.length ?? 0;
  const parts = Array.from({ length: partCount }, (_, part) => ({
    average: mean(values.flatMap((operator) => operator[part] ?? [])),
  }));
  return { operators, parts };
}

const percent = (part: number, whole: number) =>
  whole > 0 ? (100 * part) / whole : null;

function finish(
  method: MsaMethod,
  sd: MsaComponents,
  tolerance: number | null,
  values: number[][][],
  anova: MsaResult["anova"],
): MsaResult {
  if (tolerance !== null && !(tolerance > 0)) {
    throw new MsaError("TOLERANCE", "The tolerance must be above 0.");
  }
  const share = (pick: (key: keyof MsaComponents) => number | null) => ({
    repeatability: pick("repeatability"),
    reproducibility: pick("reproducibility"),
    interaction: sd.interaction === null ? null : pick("interaction"),
    grr: pick("grr"),
    partVariation: pick("partVariation"),
  });
  const sdOf = (key: keyof MsaComponents) => sd[key] ?? 0;
  const percentOfStudy = share((key) => percent(sdOf(key), sd.totalVariation));
  const percentOfTolerance =
    tolerance === null
      ? null
      : share((key) => percent(6 * sdOf(key), tolerance));
  const totalVariance = sd.totalVariation ** 2;
  const contribution = share((key) => percent(sdOf(key) ** 2, totalVariance));
  const ndc =
    sd.grr > 0
      ? Math.max(0, Math.floor((1.41 * sd.partVariation) / sd.grr))
      : null;
  const basis = tolerance === null ? "study" : "tolerance";
  const grrPercent =
    basis === "tolerance"
      ? (percentOfTolerance?.grr ?? null)
      : percentOfStudy.grr;
  return {
    method,
    sd,
    percentOfStudy,
    percentOfTolerance,
    contribution,
    ndc,
    basis,
    grrPercent,
    verdict: verdictOf(grrPercent),
    ...summaries(values),
    anova,
  };
}

/** Under 10 % acceptable, 10 to 30 % marginal, above 30 % unacceptable. */
export function verdictOf(grrPercent: number | null): MsaVerdict | null {
  if (grrPercent === null || !Number.isFinite(grrPercent)) return null;
  if (grrPercent < 10) return "acceptable";
  if (grrPercent <= 30) return "marginal";
  return "unacceptable";
}

export function averageRange(
  readings: MsaReadings,
  tolerance: number | null = null,
): MsaResult {
  const values = complete(readings);
  const shape = {
    operators: values.length,
    parts: values[0]?.length ?? 0,
    trials: values[0]?.[0]?.length ?? 0,
  };
  assertShape(values, shape);
  if (!averageRangeFits(shape)) {
    throw new MsaError(
      "AVERAGE_RANGE_SIZE",
      "The average and range method takes 2 or 3 operators, 2 or 3 trials and 2 to 10 parts; use ANOVA for other sizes.",
    );
  }
  const { operators, parts } = summaries(values);
  const rBarBar = mean(operators.map((operator) => operator.averageRange));
  const xDiff = range(operators.map((operator) => operator.average));
  const rP = range(parts.map((part) => part.average));
  const repeatability = rBarBar * (K1[shape.trials] as number);
  const avSquared =
    (xDiff * (K2[shape.operators] as number)) ** 2 -
    repeatability ** 2 / (shape.parts * shape.trials);
  const reproducibility = Math.sqrt(Math.max(0, avSquared));
  const grr = Math.hypot(repeatability, reproducibility);
  const partVariation = rP * (K3[shape.parts] as number);
  return finish(
    "average_range",
    {
      repeatability,
      reproducibility,
      interaction: null,
      grr,
      partVariation,
      totalVariation: Math.hypot(grr, partVariation),
    },
    tolerance,
    values,
    null,
  );
}

export function anova(
  readings: MsaReadings,
  tolerance: number | null = null,
  alpha: number = INTERACTION_ALPHA,
): MsaResult {
  const values = complete(readings);
  const o = values.length;
  const p = values[0]?.length ?? 0;
  const r = values[0]?.[0]?.length ?? 0;
  assertShape(values, { operators: o, parts: p, trials: r });
  const all = values.flat(2);
  const grand = mean(all);
  const { operators, parts } = summaries(values);

  const ssParts =
    o * r * parts.reduce((sum, part) => sum + (part.average - grand) ** 2, 0);
  const ssOperators =
    p *
    r *
    operators.reduce(
      (sum, operator) => sum + (operator.average - grand) ** 2,
      0,
    );
  const ssTotal = all.reduce((sum, value) => sum + (value - grand) ** 2, 0);
  let ssRepeat = 0;
  for (const operator of values) {
    for (const cell of operator) {
      const cellMean = mean(cell);
      for (const value of cell) ssRepeat += (value - cellMean) ** 2;
    }
  }
  // Rounding can leave a hair below zero.
  const ssInteraction = Math.max(0, ssTotal - ssParts - ssOperators - ssRepeat);

  const dfParts = p - 1;
  const dfOperators = o - 1;
  const dfInteraction = dfParts * dfOperators;
  const dfRepeat = p * o * (r - 1);
  const msParts = ssParts / dfParts;
  const msOperators = ssOperators / dfOperators;
  const msInteraction = ssInteraction / dfInteraction;
  const msRepeat = ssRepeat / dfRepeat;

  const fInteraction = msRepeat > 0 ? msInteraction / msRepeat : null;
  const pInteraction =
    fInteraction === null
      ? null
      : fUpperTail(fInteraction, dfInteraction, dfRepeat);
  const pooled = pInteraction === null || pInteraction > alpha;

  const rows: AnovaRow[] = [];
  let repeatVariance: number;
  let interactionVariance: number;
  let operatorVariance: number;
  let partVariance: number;
  if (pooled) {
    const ssPooled = ssInteraction + ssRepeat;
    const dfPooled = dfInteraction + dfRepeat;
    const msPooled = ssPooled / dfPooled;
    const f = (ms: number) => (msPooled > 0 ? ms / msPooled : null);
    const fP = f(msParts);
    const fO = f(msOperators);
    rows.push(
      {
        source: "parts",
        df: dfParts,
        ss: ssParts,
        ms: msParts,
        f: fP,
        p: fP === null ? null : fUpperTail(fP, dfParts, dfPooled),
      },
      {
        source: "operators",
        df: dfOperators,
        ss: ssOperators,
        ms: msOperators,
        f: fO,
        p: fO === null ? null : fUpperTail(fO, dfOperators, dfPooled),
      },
      {
        source: "repeatability",
        df: dfPooled,
        ss: ssPooled,
        ms: msPooled,
        f: null,
        p: null,
      },
    );
    repeatVariance = msPooled;
    interactionVariance = 0;
    operatorVariance = Math.max(0, (msOperators - msPooled) / (p * r));
    partVariance = Math.max(0, (msParts - msPooled) / (o * r));
  } else {
    const f = (ms: number) => (msInteraction > 0 ? ms / msInteraction : null);
    const fP = f(msParts);
    const fO = f(msOperators);
    rows.push(
      {
        source: "parts",
        df: dfParts,
        ss: ssParts,
        ms: msParts,
        f: fP,
        p: fP === null ? null : fUpperTail(fP, dfParts, dfInteraction),
      },
      {
        source: "operators",
        df: dfOperators,
        ss: ssOperators,
        ms: msOperators,
        f: fO,
        p: fO === null ? null : fUpperTail(fO, dfOperators, dfInteraction),
      },
      {
        source: "interaction",
        df: dfInteraction,
        ss: ssInteraction,
        ms: msInteraction,
        f: fInteraction,
        p: pInteraction,
      },
      {
        source: "repeatability",
        df: dfRepeat,
        ss: ssRepeat,
        ms: msRepeat,
        f: null,
        p: null,
      },
    );
    repeatVariance = msRepeat;
    interactionVariance = Math.max(0, (msInteraction - msRepeat) / r);
    operatorVariance = Math.max(0, (msOperators - msInteraction) / (p * r));
    partVariance = Math.max(0, (msParts - msInteraction) / (o * r));
  }
  rows.push({
    source: "total",
    df: all.length - 1,
    ss: ssTotal,
    ms: null,
    f: null,
    p: null,
  });

  const repeatability = Math.sqrt(repeatVariance);
  const reproducibility = Math.sqrt(operatorVariance + interactionVariance);
  const grr = Math.sqrt(
    repeatVariance + operatorVariance + interactionVariance,
  );
  const partVariation = Math.sqrt(partVariance);
  return finish(
    "anova",
    {
      repeatability,
      reproducibility,
      interaction: Math.sqrt(interactionVariance),
      grr,
      partVariation,
      totalVariation: Math.hypot(grr, partVariation),
    },
    tolerance,
    values,
    { rows, interactionPooled: pooled },
  );
}

export function analyseStudy(
  method: MsaMethod,
  readings: MsaReadings,
  tolerance: number | null,
): MsaResult {
  return method === "anova"
    ? anova(readings, tolerance)
    : averageRange(readings, tolerance);
}

// --- F distribution -----------------------------------------------------------

/** P(F > f) for an F distribution with d1 and d2 degrees of freedom. */
export function fUpperTail(f: number, d1: number, d2: number): number {
  if (!(f > 0)) return 1;
  if (!Number.isFinite(f)) return 0;
  const x = d2 / (d2 + d1 * f);
  return regularizedBeta(x, d2 / 2, d1 / 2);
}

/** ln(Gamma(x)) for x > 0 (Lanczos, g = 7). */
export function logGamma(x: number): number {
  const c = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028,
    771.32342877765313, -176.61502916214059, 12.507343278686905,
    -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
  ];
  if (x < 0.5) {
    // Reflection keeps small arguments accurate.
    return (
      Math.log(Math.PI / Math.abs(Math.sin(Math.PI * x))) - logGamma(1 - x)
    );
  }
  const z = x - 1;
  let sum = c[0] as number;
  for (let i = 1; i < 9; i++) sum += (c[i] as number) / (z + i);
  const t = z + 7.5;
  return (
    0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(sum)
  );
}

/** The regularized incomplete beta function I_x(a, b). */
export function regularizedBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const front = Math.exp(
    logGamma(a + b) -
      logGamma(a) -
      logGamma(b) +
      a * Math.log(x) +
      b * Math.log(1 - x),
  );
  // The continued fraction converges fast on this side; flip otherwise.
  if (x < (a + 1) / (a + b + 2)) return (front * betaFraction(x, a, b)) / a;
  return 1 - (front * betaFraction(1 - x, b, a)) / b;
}

/** Lentz's method for the incomplete beta continued fraction. */
function betaFraction(x: number, a: number, b: number): number {
  const tiny = 1e-300;
  let c = 1;
  let d = 1 - ((a + b) * x) / (a + 1);
  if (Math.abs(d) < tiny) d = tiny;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= 300; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((a + m2 - 1) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < tiny) d = tiny;
    c = 1 + aa / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (a + b + m) * x) / ((a + m2) * (a + m2 + 1));
    d = 1 + aa * d;
    if (Math.abs(d) < tiny) d = tiny;
    c = 1 + aa / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    const step = d * c;
    h *= step;
    if (Math.abs(step - 1) < 1e-14) break;
  }
  return h;
}

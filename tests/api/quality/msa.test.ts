import { describe, expect, it } from "vitest";
import {
  analyseStudy,
  anova,
  assertShape,
  averageRange,
  averageRangeFits,
  filledCount,
  fUpperTail,
  isComplete,
  logGamma,
  MsaError,
  type MsaReadings,
  regularizedBeta,
  verdictOf,
} from "../../../apps/api/src/quality/msa";

// The textbook crossed study: 3 operators, 10 parts, 3 trials. Rows are
// trials, columns parts; turned into [operator][part][trial] below.
const A = [
  [0.29, -0.56, 1.34, 0.47, -0.8, 0.02, 0.59, -0.31, 2.26, -1.36],
  [0.41, -0.68, 1.17, 0.5, -0.92, -0.11, 0.75, -0.2, 1.99, -1.25],
  [0.64, -0.58, 1.27, 0.64, -0.84, -0.21, 0.66, -0.17, 2.01, -1.31],
];
const B = [
  [0.08, -0.47, 1.19, 0.01, -0.56, -0.2, 0.47, -0.63, 1.8, -1.68],
  [0.25, -1.22, 0.94, 1.03, -1.2, 0.22, 0.55, 0.08, 2.12, -1.62],
  [0.07, -0.68, 1.34, 0.2, -1.28, 0.06, 0.83, -0.34, 2.19, -1.5],
];
const C = [
  [0.04, -1.38, 0.88, 0.14, -1.46, -0.29, 0.02, -0.46, 1.77, -1.49],
  [-0.11, -1.13, 1.09, 0.2, -1.07, -0.67, 0.01, -0.56, 1.45, -1.77],
  [-0.15, -0.96, 0.67, 0.11, -1.45, -0.49, 0.21, -0.49, 1.87, -2.16],
];
const byTrial = (trials: number[][]) =>
  (trials[0] as number[]).map((_, part) =>
    trials.map((trial) => trial[part] as number),
  );
const STUDY: MsaReadings = [byTrial(A), byTrial(B), byTrial(C)];

/** A study built from a formula, for sizes the textbook doesn't cover. */
function build(
  operators: number,
  parts: number,
  trials: number,
  value: (o: number, p: number, t: number) => number,
): number[][][] {
  return Array.from({ length: operators }, (_, o) =>
    Array.from({ length: parts }, (_, p) =>
      Array.from({ length: trials }, (_, t) => value(o, p, t)),
    ),
  );
}

describe("average and range", () => {
  it("matches the textbook study", () => {
    const result = averageRange(STUDY);
    expect(result.sd.repeatability).toBeCloseTo(0.20186, 4);
    expect(result.sd.reproducibility).toBeCloseTo(0.22967, 4);
    expect(result.sd.grr).toBeCloseTo(0.30577, 4);
    expect(result.sd.partVariation).toBeCloseTo(1.1046, 3);
    expect(result.sd.totalVariation).toBeCloseTo(1.14613, 4);
    expect(result.percentOfStudy.repeatability).toBeCloseTo(17.61, 1);
    expect(result.percentOfStudy.reproducibility).toBeCloseTo(20.04, 1);
    expect(result.percentOfStudy.grr).toBeCloseTo(26.68, 1);
    expect(result.percentOfStudy.partVariation).toBeCloseTo(96.38, 1);
    expect(result.percentOfStudy.interaction).toBeNull();
    expect(result.ndc).toBe(5);
    expect(result.basis).toBe("study");
    expect(result.verdict).toBe("marginal");
    expect(result.anova).toBeNull();
    expect(result.operators.map((o) => o.averageRange)).toEqual([
      expect.closeTo(0.184, 3),
      expect.closeTo(0.513, 3),
      expect.closeTo(0.328, 3),
    ]);
    expect(result.operators.map((o) => o.average)).toEqual([
      expect.closeTo(0.1903, 3),
      expect.closeTo(0.0683, 3),
      expect.closeTo(-0.2543, 3),
    ]);
    expect(result.parts).toHaveLength(10);
  });

  it("reads the verdict from the tolerance when one is given", () => {
    const result = averageRange(STUDY, 12);
    // 6 x 0.30577 / 12 = 15.29 %
    expect(result.percentOfTolerance?.grr).toBeCloseTo(15.29, 1);
    expect(result.percentOfTolerance?.partVariation).toBeCloseTo(55.23, 1);
    expect(result.basis).toBe("tolerance");
    expect(result.grrPercent).toBeCloseTo(15.29, 1);
    expect(result.verdict).toBe("marginal");
    expect(averageRange(STUDY, 40).verdict).toBe("acceptable");
    expect(averageRange(STUDY, 4).verdict).toBe("unacceptable");
  });

  it("adds up the variance contributions", () => {
    const { contribution } = averageRange(STUDY);
    expect(
      (contribution.grr ?? 0) + (contribution.partVariation ?? 0),
    ).toBeCloseTo(100, 6);
    expect(
      (contribution.repeatability ?? 0) + (contribution.reproducibility ?? 0),
    ).toBeCloseTo(contribution.grr ?? 0, 6);
  });

  it("floors reproducibility at 0 when operators agree", () => {
    // Operators differ by nothing; only repeatability is left.
    const readings = build(2, 5, 2, (_o, p, t) => p + (t === 0 ? 0.1 : -0.1));
    const result = averageRange(readings);
    expect(result.sd.reproducibility).toBe(0);
    expect(result.sd.grr).toBeCloseTo(result.sd.repeatability, 10);
  });

  it("only takes the sizes its constants cover", () => {
    expect(averageRangeFits({ operators: 3, parts: 10, trials: 3 })).toBe(true);
    expect(averageRangeFits({ operators: 2, parts: 2, trials: 2 })).toBe(true);
    expect(averageRangeFits({ operators: 4, parts: 10, trials: 3 })).toBe(
      false,
    );
    expect(averageRangeFits({ operators: 3, parts: 11, trials: 3 })).toBe(
      false,
    );
    expect(averageRangeFits({ operators: 3, parts: 10, trials: 4 })).toBe(
      false,
    );
    expect(() =>
      averageRange(build(4, 5, 2, (o, p, t) => o + p + t / 10)),
    ).toThrow(MsaError);
    try {
      averageRange(build(3, 5, 4, (o, p, t) => o + p + t / 10));
    } catch (error) {
      expect((error as MsaError).code).toBe("AVERAGE_RANGE_SIZE");
    }
  });
});

describe("ANOVA", () => {
  it("splits the textbook study's sums of squares", () => {
    const result = anova(STUDY);
    const unpooled = anova(STUDY, null, 1);
    const row = (source: string) =>
      unpooled.anova?.rows.find((entry) => entry.source === source);
    expect(row("operators")?.ss).toBeCloseTo(3.1673, 3);
    expect(row("parts")?.ss).toBeCloseTo(88.3619, 3);
    expect(row("interaction")?.ss).toBeCloseTo(0.359, 3);
    expect(row("repeatability")?.ss).toBeCloseTo(2.7589, 3);
    expect(row("total")?.ss).toBeCloseTo(94.6471, 3);
    expect(row("operators")?.df).toBe(2);
    expect(row("parts")?.df).toBe(9);
    expect(row("interaction")?.df).toBe(18);
    expect(row("repeatability")?.df).toBe(60);
    expect(row("total")?.df).toBe(89);
    expect(row("interaction")?.f).toBeCloseTo(0.4339, 3);
    expect(row("interaction")?.p).toBeCloseTo(0.974, 2);
    // Not significant at 0.05: pooled into repeatability.
    expect(result.anova?.interactionPooled).toBe(true);
    expect(result.anova?.rows.map((entry) => entry.source)).toEqual([
      "parts",
      "operators",
      "repeatability",
      "total",
    ]);
    expect(result.anova?.rows[2]?.df).toBe(78);
  });

  it("gives the pooled variance components", () => {
    const result = anova(STUDY);
    expect(result.sd.repeatability ** 2).toBeCloseTo(0.03997, 4);
    expect(result.sd.reproducibility ** 2).toBeCloseTo(0.05146, 4);
    expect(result.sd.grr ** 2).toBeCloseTo(0.09143, 4);
    expect(result.sd.partVariation ** 2).toBeCloseTo(1.08645, 4);
    expect(result.sd.totalVariation ** 2).toBeCloseTo(1.17788, 4);
    expect(result.sd.interaction).toBe(0);
    expect(result.contribution.grr).toBeCloseTo(7.76, 1);
    expect(result.percentOfStudy.grr).toBeCloseTo(27.86, 1);
    expect(result.ndc).toBe(4);
    expect(result.verdict).toBe("marginal");
  });

  it("keeps a significant interaction in reproducibility", () => {
    // Operator 1 reads high on odd parts only: an operator-by-part effect.
    const readings = build(3, 6, 3, (o, p, t) => {
      const noise = [0.01, -0.012, 0.003][t] as number;
      const bias = o === 1 && p % 2 === 1 ? 0.5 : 0;
      return p * 2 + bias + noise * (o + 1);
    });
    const result = anova(readings);
    expect(result.anova?.interactionPooled).toBe(false);
    const interaction = result.anova?.rows.find(
      (row) => row.source === "interaction",
    );
    expect(interaction?.p).toBeLessThan(0.05);
    expect(result.sd.interaction).toBeGreaterThan(0);
    // Reproducibility holds the interaction on top of the operators.
    expect(result.sd.reproducibility).toBeGreaterThanOrEqual(
      result.sd.interaction ?? 0,
    );
    // Its F tests parts and operators against the interaction.
    const parts = result.anova?.rows.find((row) => row.source === "parts");
    expect(parts?.f).toBeCloseTo((parts?.ms ?? 0) / (interaction?.ms ?? 1), 8);
    expect(result.sd.grr ** 2).toBeCloseTo(
      result.sd.repeatability ** 2 + result.sd.reproducibility ** 2,
      10,
    );
    expect(result.percentOfStudy.interaction).not.toBeNull();
  });

  it("handles sizes beyond the hand method", () => {
    const readings = build(
      5,
      12,
      4,
      (o, p, t) =>
        Math.sin(p) * 3 + o * 0.05 + ((t * 7 + o * 3 + p) % 5) * 0.01,
    );
    const result = anova(readings);
    expect(result.operators).toHaveLength(5);
    expect(result.parts).toHaveLength(12);
    expect(result.sd.grr).toBeGreaterThan(0);
    expect(result.verdict).not.toBeNull();
  });

  it("does not divide by zero when every reading is the same", () => {
    const result = anova(build(2, 3, 2, () => 5));
    expect(result.sd.grr).toBe(0);
    expect(result.sd.totalVariation).toBe(0);
    expect(result.percentOfStudy.grr).toBeNull();
    expect(result.ndc).toBeNull();
    expect(result.verdict).toBeNull();
  });

  it("is the method analyseStudy picks", () => {
    expect(analyseStudy("anova", STUDY, null).method).toBe("anova");
    expect(analyseStudy("average_range", STUDY, null).method).toBe(
      "average_range",
    );
  });
});

describe("readings", () => {
  it("refuses gaps, wrong shapes and bad numbers", () => {
    const gap = structuredClone(STUDY);
    (gap[0] as (number | null)[][])[0] = [0.29, null, 0.64];
    expect(isComplete(gap)).toBe(false);
    expect(filledCount(gap)).toEqual({ filled: 89, total: 90 });
    expect(() => averageRange(gap)).toThrow(/missing/);
    expect(() => anova(gap)).toThrow(MsaError);
    expect(() =>
      assertShape(STUDY, { operators: 3, parts: 9, trials: 3 }),
    ).toThrow(/3 operators x 9 parts x 3 trials/);
    expect(() =>
      assertShape([[[1, 2]], [[1, 2]]], { operators: 2, parts: 1, trials: 2 }),
    ).toThrow(/at least 2/);
    const bad = build(2, 2, 2, () => Number.NaN);
    expect(() => anova(bad)).toThrow(/finite/);
    expect(() => averageRange(STUDY, 0)).toThrow(/tolerance/);
  });
});

describe("verdict", () => {
  it("uses 10 and 30 percent", () => {
    expect(verdictOf(9.99)).toBe("acceptable");
    expect(verdictOf(10)).toBe("marginal");
    expect(verdictOf(30)).toBe("marginal");
    expect(verdictOf(30.01)).toBe("unacceptable");
    expect(verdictOf(null)).toBeNull();
    expect(verdictOf(Number.POSITIVE_INFINITY)).toBeNull();
  });
});

describe("F distribution", () => {
  it("matches known critical values", () => {
    expect(fUpperTail(3.3258, 5, 10)).toBeCloseTo(0.05, 3);
    expect(fUpperTail(3.1504, 2, 60)).toBeCloseTo(0.05, 3);
    expect(fUpperTail(4.9646, 1, 10)).toBeCloseTo(0.05, 3);
    expect(fUpperTail(10.044, 1, 10)).toBeCloseTo(0.01, 3);
    expect(fUpperTail(4.9774, 2, 60)).toBeCloseTo(0.01, 3);
  });

  it("is a half at 1 for equal degrees of freedom", () => {
    for (const d of [1, 2, 5, 30]) {
      expect(fUpperTail(1, d, d)).toBeCloseTo(0.5, 8);
    }
  });

  it("runs from 1 to 0", () => {
    expect(fUpperTail(0, 3, 7)).toBe(1);
    expect(fUpperTail(-1, 3, 7)).toBe(1);
    expect(fUpperTail(Number.POSITIVE_INFINITY, 3, 7)).toBe(0);
    expect(fUpperTail(1e6, 3, 7)).toBeLessThan(1e-10);
    let last = 1;
    for (const f of [0.1, 0.5, 1, 2, 4, 8]) {
      const p = fUpperTail(f, 4, 12);
      expect(p).toBeLessThan(last);
      last = p;
    }
  });

  it("has a sound gamma and beta underneath", () => {
    expect(logGamma(1)).toBeCloseTo(0, 10);
    expect(logGamma(5)).toBeCloseTo(Math.log(24), 10);
    expect(logGamma(0.5)).toBeCloseTo(Math.log(Math.sqrt(Math.PI)), 10);
    expect(logGamma(0.1)).toBeCloseTo(2.252712651734206, 8);
    expect(regularizedBeta(0.5, 2, 2)).toBeCloseTo(0.5, 10);
    // I_x(1, 1) = x
    expect(regularizedBeta(0.3, 1, 1)).toBeCloseTo(0.3, 10);
    // I_x(a, 1) = x^a
    expect(regularizedBeta(0.4, 3, 1)).toBeCloseTo(0.064, 10);
    expect(regularizedBeta(0, 2, 3)).toBe(0);
    expect(regularizedBeta(1, 2, 3)).toBe(1);
  });
});

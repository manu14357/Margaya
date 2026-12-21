import { describe, expect, it } from "vitest";
import {
  analyse,
  capability,
  type SpcReading,
  signalsOf,
  subgroups,
} from "../../../apps/api/src/quality/spc";

const NO_LIMITS = { lower: null, upper: null };

const lot = (name: string, values: number[], day: number): SpcReading[] =>
  values.map((value) => ({
    lotId: name,
    lotNumber: name,
    at: new Date(Date.UTC(2026, 0, day)),
    value,
  }));

describe("capability", () => {
  it("compares both limits with the spread", () => {
    // 6 sigma fits the tolerance twice over; the mean sits off centre.
    const { cp, cpk } = capability(10.5, 0.5, { lower: 7, upper: 13 });
    expect(cp).toBeCloseTo(2);
    expect(cpk).toBeCloseTo(2.5 / 1.5);
  });

  it("looks at one side only when there is one limit", () => {
    expect(capability(5, 1, { lower: 2, upper: null })).toEqual({
      cp: null,
      cpk: 1,
    });
  });

  it("gives nothing without spread or limits", () => {
    expect(capability(5, 0, { lower: 0, upper: 10 })).toEqual({
      cp: null,
      cpk: null,
    });
    expect(capability(5, 1, NO_LIMITS)).toEqual({ cp: null, cpk: null });
  });

  it("is negative when the mean is outside the limits", () => {
    expect(capability(14, 1, { lower: 7, upper: 13 }).cpk).toBeLessThan(0);
  });
});

describe("subgroups", () => {
  it("keeps up to ten readings together", () => {
    expect(subgroups([1, 2, 3])).toEqual([[1, 2, 3]]);
    expect(subgroups(Array.from({ length: 10 }, (_, i) => i))).toHaveLength(1);
  });

  it("splits larger lots in fives and never leaves one alone", () => {
    const sizes = (length: number) =>
      subgroups(Array.from({ length }, (_, i) => i)).map((g) => g.length);
    expect(sizes(12)).toEqual([5, 5, 2]);
    expect(sizes(11)).toEqual([5, 6]);
    expect(sizes(125)).toEqual(Array.from({ length: 25 }, () => 5));
  });
});

describe("signalsOf", () => {
  const flat = (values: number[]) =>
    values.map((value) => ({ value, lower: -3, upper: 3 }));

  it("marks points outside the limits", () => {
    expect(signalsOf(flat([0, 4, -4, 3]), 0)).toEqual([
      null,
      "outside",
      "outside",
      null,
    ]);
  });

  it("marks the eighth point in a row on one side", () => {
    const signals = signalsOf(flat([-1, 1, 1, 1, 1, 1, 1, 1, 1, 1, -1]), 0);
    expect(signals.indexOf("run")).toBe(8);
    expect(signals.filter(Boolean)).toHaveLength(2);
  });

  it("starts again at a point on the centre", () => {
    expect(
      signalsOf(flat([1, 1, 1, 1, 0, 1, 1, 1, 1]), 0).every((s) => s === null),
    ).toBe(true);
  });
});

describe("analyse", () => {
  it("needs two readings", () => {
    expect(analyse(lot("A", [1], 1), NO_LIMITS)).toBeNull();
  });

  it("charts lots of several readings as X-bar and R", () => {
    const result = analyse(
      [
        ...lot("A", [10, 12, 11, 9, 8], 1),
        ...lot("B", [11, 13, 12, 10, 9], 2),
        ...lot("C", [9, 11, 10, 8, 7], 3),
      ],
      { lower: 0, upper: 20 },
    );
    expect(result?.chart).toBe("xbar_r");
    expect(result?.points.map((p) => p.value)).toEqual([10, 11, 9]);
    expect(result?.mean).toBeCloseTo(10);
    expect(result?.rangeMean).toBeCloseTo(4);
    // The textbook limits: mean + A2 x R-bar (A2 = 0.577) and D4 x R-bar.
    expect(result?.points[0]?.upper).toBeCloseTo(10 + 0.577 * 4, 2);
    expect(result?.points[0]?.rangeUpper).toBeCloseTo(2.114 * 4, 3);
    expect(result?.points[0]?.rangeLower).toBe(0);
    expect(result?.cp).toBeCloseTo(20 / (6 * (4 / 2.326)), 3);
    expect(result?.enough).toBe(false);
  });

  it("gives each lot limits for its own size", () => {
    const result = analyse(
      [...lot("A", [10, 12], 1), ...lot("B", [9, 11, 10, 12, 8, 10, 11, 9], 2)],
      NO_LIMITS,
    );
    const [small, large] = result?.points ?? [];
    const reach = (p?: { lower: number; upper: number }) =>
      p ? p.upper - p.lower : 0;
    expect(reach(small) / reach(large)).toBeCloseTo(2);
  });

  it("charts single readings as individuals with a moving range", () => {
    const result = analyse(
      [10, 12, 11, 13].flatMap((value, i) => lot(`L${i}`, [value], i + 1)),
      NO_LIMITS,
    );
    expect(result?.chart).toBe("individuals");
    expect(result?.points.map((p) => p.range)).toEqual([null, 2, 1, 2]);
    // 2.66 x the mean moving range, the textbook factor.
    expect((result?.points[0]?.upper ?? 0) - 11.5).toBeCloseTo(
      2.66 * (5 / 3),
      1,
    );
    expect(result?.cpk).toBeNull();
  });

  it("stays calm when every reading is the same", () => {
    const result = analyse(
      [1, 2, 3].flatMap((day) => lot(`L${day}`, [0.1, 0.1, 0.1], day)),
      { lower: 0, upper: 1 },
    );
    expect(result?.sigma).toBe(0);
    expect(result?.cpk).toBeNull();
    expect(result?.points.every((p) => p.signal === null)).toBe(true);
  });
});

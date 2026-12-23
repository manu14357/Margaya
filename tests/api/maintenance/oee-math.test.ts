import { describe, expect, it } from "vitest";
import {
  clip,
  coveredIn,
  coveredMs,
  meanTimeBetweenFailures,
  mergeIntervals,
  oeeOf,
  overlapMs,
  subtractIntervals,
  sumOeeInputs,
} from "../../../apps/api/src/maintenance/oee-math";

const H = 3_600_000;
const span = (from: number, to: number) => ({ start: from * H, end: to * H });

describe("intervals", () => {
  it("merges overlaps and drops empty ones", () => {
    expect(
      mergeIntervals([span(3, 5), span(1, 2), span(4, 6), span(7, 7)]),
    ).toEqual([span(1, 2), span(3, 6)]);
    expect(coveredMs([span(0, 2), span(1, 3)])).toBe(3 * H);
  });

  it("counts only what falls inside the windows, overlaps once", () => {
    // Working 8-12 and 13-17; down 11-14 and again 11-12.
    const windows = [span(8, 12), span(13, 17)];
    expect(overlapMs([span(11, 14), span(11, 12)], windows)).toBe(2 * H);
    expect(overlapMs([], windows)).toBe(0);
  });

  it("clips to a range", () => {
    expect(clip([span(0, 5), span(6, 9)], 2 * H, 7 * H)).toEqual([
      span(2, 5),
      span(6, 7),
    ]);
  });
});

describe("intervals without others, and lookups", () => {
  it("takes pieces out, at the ends and in the middle", () => {
    expect(
      subtractIntervals(
        [span(8, 12), span(13, 17)],
        [span(7, 9), span(10, 11), span(16, 20)],
      ),
    ).toEqual([span(9, 10), span(11, 12), span(13, 16)]);
    expect(subtractIntervals([span(8, 12)], [span(8, 12)])).toEqual([]);
    expect(subtractIntervals([span(8, 12)], [])).toEqual([span(8, 12)]);
  });

  it("covers a span of merged intervals like clipping would", () => {
    const merged = Array.from({ length: 50 }, (_, day) =>
      span(day * 24 + 8, day * 24 + 16),
    );
    for (const [from, to] of [
      [0, 1200],
      [10, 30],
      [16, 32],
      [500, 501],
      [2000, 3000],
    ] as const) {
      expect(coveredIn(merged, from * H, to * H)).toBe(
        coveredMs(clip(merged, from * H, to * H)),
      );
    }
  });
});

describe("mean time between failures", () => {
  it("is operating time over failures", () => {
    expect(meanTimeBetweenFailures(600, 4)).toBe(150);
    expect(meanTimeBetweenFailures(100, 3)).toBe(33.3);
  });

  it("is no figure without a failure", () => {
    expect(meanTimeBetweenFailures(600, 0)).toBeNull();
  });
});

describe("OEE", () => {
  it("multiplies availability, performance and quality", () => {
    // 480 planned, 400 running, 300 minutes' worth of pieces, 95 of 100 good.
    const result = oeeOf({
      plannedMinutes: 480,
      runningMinutes: 400,
      producingMinutes: 400,
      idealMinutes: 300,
      good: 95,
      scrap: 5,
    });
    expect(result.availability).toBe(0.833);
    expect(result.performance).toBe(0.75);
    expect(result.quality).toBe(0.95);
    expect(result.oee).toBe(0.594);
    expect(result.performanceCapped).toBe(false);
  });

  it("sets the pieces against all the time it ran, overtime too", () => {
    const result = oeeOf({
      plannedMinutes: 480,
      runningMinutes: 480,
      producingMinutes: 600,
      idealMinutes: 540,
      good: 90,
      scrap: 0,
    });
    expect(result.availability).toBe(1);
    expect(result.performance).toBe(0.9);
    expect(result.performanceCapped).toBe(false);
  });

  it("caps performance at 100% and says so", () => {
    const result = oeeOf({
      plannedMinutes: 100,
      runningMinutes: 100,
      producingMinutes: 100,
      idealMinutes: 130,
      good: 10,
      scrap: 0,
    });
    expect(result.performance).toBe(1);
    expect(result.performanceCapped).toBe(true);
    expect(result.oee).toBe(1);
  });

  it("has no availability without working time, and no product then", () => {
    const result = oeeOf({
      plannedMinutes: 0,
      runningMinutes: 0,
      producingMinutes: 0,
      idealMinutes: 10,
      good: 1,
      scrap: 0,
    });
    expect(result.availability).toBeNull();
    expect(result.performance).toBeNull();
    expect(result.oee).toBeNull();
  });

  it("has no performance or quality without counted pieces", () => {
    const none = oeeOf({
      plannedMinutes: 480,
      runningMinutes: 480,
      producingMinutes: 480,
      idealMinutes: 0,
      good: 0,
      scrap: 0,
    });
    expect(none.availability).toBe(1);
    expect(none.performance).toBeNull();
    expect(none.quality).toBeNull();
    expect(none.oee).toBeNull();
    const off = oeeOf({
      plannedMinutes: 480,
      runningMinutes: 240,
      producingMinutes: 240,
      idealMinutes: null,
      good: null,
      scrap: null,
    });
    expect(off.availability).toBe(0.5);
    expect(off.quality).toBeNull();
  });

  it("never shows availability above 100%", () => {
    expect(
      oeeOf({
        plannedMinutes: 60,
        runningMinutes: 90,
        producingMinutes: 90,
        idealMinutes: null,
        good: null,
        scrap: null,
      }).availability,
    ).toBe(1);
  });

  it("adds work centers up before dividing", () => {
    const total = sumOeeInputs([
      {
        plannedMinutes: 100,
        runningMinutes: 50,
        producingMinutes: 50,
        idealMinutes: 40,
        good: 9,
        scrap: 1,
      },
      {
        plannedMinutes: 300,
        runningMinutes: 300,
        producingMinutes: 300,
        idealMinutes: null,
        good: null,
        scrap: null,
      },
    ]);
    expect(total).toEqual({
      plannedMinutes: 400,
      runningMinutes: 350,
      producingMinutes: 350,
      idealMinutes: 40,
      good: 9,
      scrap: 1,
    });
    expect(
      sumOeeInputs([
        {
          plannedMinutes: 1,
          runningMinutes: 1,
          producingMinutes: 1,
          idealMinutes: null,
          good: null,
          scrap: null,
        },
      ]).good,
    ).toBeNull();
  });
});

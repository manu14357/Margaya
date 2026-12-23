import { describe, expect, it } from "vitest";
import {
  roundKeepingTotal,
  suggestDemand,
} from "../../../apps/api/src/ai-commercial/forecast-math";

const repeat = (value: number, times: number) =>
  Array.from({ length: times }, () => value);

const chosen = (history: number[], weeks = 4, decimals = 0) => {
  const suggestion = suggestDemand({ history, weeks, decimals });
  if (!suggestion.ok) throw new Error("no suggestion");
  return suggestion;
};

describe("a suggested weekly demand", () => {
  it("refuses with too little history", () => {
    expect(suggestDemand({ history: [], weeks: 4, decimals: 0 })).toEqual({
      ok: false,
      reason: "too_little_history",
      historyWeeks: 0,
      weeksWithDemand: 0,
    });
    // Weeks before the first sale are not history.
    expect(
      suggestDemand({
        history: [...repeat(0, 40), ...repeat(5, 11)],
        weeks: 4,
        decimals: 0,
      }),
    ).toMatchObject({ ok: false, historyWeeks: 11 });
    expect(
      suggestDemand({
        history: [5, ...repeat(0, 20), 3, 0, 2],
        weeks: 4,
        decimals: 0,
      }),
    ).toMatchObject({ ok: false, weeksWithDemand: 3 });
  });

  it("repeats a steady demand with the simplest method and no error", () => {
    expect(chosen(repeat(10, 20))).toMatchObject({
      method: "moving_average",
      parameter: 4,
      error: 0,
      average: 10,
      testedWeeks: 12,
      values: [10, 10, 10, 10],
    });
  });

  it("follows a level that jumped", () => {
    const suggestion = chosen([...repeat(10, 12), ...repeat(30, 12)]);
    expect(suggestion.values).toEqual([30, 30, 30, 30]);
    expect(suggestion.methods.map(({ error }) => error)).toEqual(
      suggestion.methods.map(({ error }) => error).sort((a, b) => a - b),
    );
  });

  it("averages noise instead of chasing it", () => {
    const history = Array.from({ length: 40 }, (_, i) => (i % 2 ? 14 : 6));
    const suggestion = chosen(history);
    for (const value of suggestion.values) {
      expect(value).toBeGreaterThanOrEqual(9);
      expect(value).toBeLessThanOrEqual(11);
    }
  });

  it("repeats last year's season once it can be tested", () => {
    const season = (week: number) => (week % 52 < 6 ? 100 : 5);
    const history = Array.from({ length: 104 }, (_, week) => season(week));
    const suggestion = chosen(history, 8);
    expect(suggestion).toMatchObject({ method: "seasonal_naive", error: 0 });
    expect(suggestion.values).toEqual([100, 100, 100, 100, 100, 100, 5, 5]);
    // A later grid starts later in the season.
    expect(
      suggestDemand({ history, weeks: 3, skip: 5, decimals: 0 }),
    ).toMatchObject({ values: [100, 5, 5] });
    // Too few weeks beyond a year: it isn't even tried.
    expect(
      chosen(history.slice(0, 55)).methods.map(({ method }) => method),
    ).not.toContain("seasonal_naive");
  });

  it("never suggests less than nothing", () => {
    const falling = Array.from({ length: 30 }, (_, i) => Math.max(20 - i, 0));
    for (const value of chosen(falling).values) {
      expect(value).toBeGreaterThanOrEqual(0);
    }
  });

  it("rounds to the unit and keeps the total", () => {
    expect(roundKeepingTotal(repeat(0.4, 5), 0)).toEqual([0, 1, 0, 1, 0]);
    expect(roundKeepingTotal(repeat(2.5, 4), 0)).toEqual([3, 2, 3, 2]);
    expect(roundKeepingTotal(repeat(1.234, 2), 2)).toEqual([1.23, 1.24]);
    expect(chosen(repeat(2.5, 20), 2, 3).values).toEqual([2.5, 2.5]);
  });
});

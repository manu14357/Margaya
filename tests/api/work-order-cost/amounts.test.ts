import { describe, expect, it } from "vitest";
import {
  averageCost,
  averageWithout,
} from "../../../apps/api/src/item-cost/average";
import {
  hourlyRate,
  outsideAmount,
  receivedShare,
  timeAmount,
  uncoveredSeconds,
} from "../../../apps/api/src/work-order-cost/amounts";
import { dashboardBuckets } from "../../../apps/api/src/work-order-cost/dashboard-buckets";

describe("the hourly rate of a work order", () => {
  it("reads minor units in the currency's own decimals", () => {
    expect(hourlyRate(6050, "USD")).toBe("60.5");
    expect(hourlyRate(6050, "JPY")).toBe("6050");
    expect(hourlyRate(6050, "KWD")).toBe("6.05");
    // An average over three work centers.
    expect(hourlyRate(10000 / 3, "USD")).toBe("33.333333");
  });

  it("rounds an amount once, at the end", () => {
    expect(timeAmount(1, "60")).toBe("0.0167");
    expect(timeAmount(3600, "60")).toBe("60");
    expect(timeAmount(-5, "60")).toBe("0");
  });
});

describe("outsideAmount", () => {
  const line = { lineQuantity: "10", unitPrice: "2.5", setupPrice: "15" };
  it("spreads the line's setup over the pieces ordered", () => {
    expect(outsideAmount({ ...line, pieces: "4" })).toBe("16");
    expect(outsideAmount({ ...line, pieces: "10" })).toBe("40");
  });
  it("charges pieces past the order at the same price", () => {
    expect(outsideAmount({ ...line, pieces: "11" })).toBe("44");
  });
  it("rounds once, to the ledger's scale", () => {
    expect(
      outsideAmount({
        pieces: "1",
        lineQuantity: "3",
        unitPrice: "1",
        setupPrice: "0",
      }),
    ).toBe("1");
    expect(
      outsideAmount({
        pieces: "1",
        lineQuantity: "3",
        unitPrice: "0",
        setupPrice: "1",
      }),
    ).toBe("0.3333");
    expect(outsideAmount({ ...line, lineQuantity: "0", pieces: "1" })).toBe(
      "0",
    );
  });
});

describe("uncoveredSeconds", () => {
  const entry = (id: string, start: number, seconds: number) => ({
    id,
    startMs: start * 1000,
    seconds,
  });

  it("counts each hour of work once, in start order", () => {
    const seconds = uncoveredSeconds([
      entry("late", 90, 60),
      entry("machine", 30, 90),
      entry("person", 0, 60),
      entry("inside", 40, 10),
    ]);
    expect(Object.fromEntries(seconds)).toEqual({
      person: 60,
      machine: 60,
      inside: 0,
      late: 30,
    });
  });

  it("is zero for no time and for a second person in the same hour", () => {
    const seconds = uncoveredSeconds([
      entry("a", 0, 60),
      entry("b", 0, 60),
      entry("c", 0, 0),
    ]);
    expect([...seconds.values()].reduce((sum, value) => sum + value, 0)).toBe(
      60,
    );
  });
});

describe("receivedShare", () => {
  const share = (input: Partial<Parameters<typeof receivedShare>[0]>) =>
    receivedShare({
      charged: "100",
      backflushed: "0",
      moved: "0",
      received: "4",
      wanted: "10",
      final: false,
      ...input,
    });

  it("spreads the cost so far over the pieces wanted", () => {
    expect(share({})).toBe("40");
    expect(share({ moved: "40", received: "7" })).toBe("30");
  });

  it("gives material taken with the pieces to those pieces alone", () => {
    // 20 backflushed for these 4, and 4 of 10 of the other 80.
    expect(share({ backflushed: "20" })).toBe("52");
  });

  it("takes what is left with the last pieces", () => {
    expect(share({ final: true, moved: "33.3333" })).toBe("66.6667");
    expect(share({ received: "12", moved: "40" })).toBe("60");
  });

  it("never moves less than nothing or more than is left", () => {
    expect(share({ moved: "90" })).toBe("0");
    expect(share({ charged: "0" })).toBe("0");
    expect(share({ charged: "-5" })).toBe("0");
  });
});

describe("the moving average", () => {
  const average = (onHand: string, cost: string | null) =>
    averageCost({ onHand, cost, quantity: "5", unitCost: "20" });

  it("weighs the new cost with what is on hand", () => {
    expect(average("15", "10")).toBe("12.5");
  });

  it("takes the new cost with nothing, or less, on hand", () => {
    expect(average("0", "10")).toBe("20");
    expect(average("-3", "10")).toBe("20");
    expect(average("15", null)).toBe("20");
  });

  it("takes a receipt out again", () => {
    const without = (onHand: string, cost: string) =>
      averageWithout({ onHand, cost, quantity: "5", unitCost: "20" });
    expect(without("20", "12.5")).toBe("10");
    expect(without("5", "20")).toBeNull();
    // Some of it left meanwhile: the rest can't be worth less than nothing.
    expect(without("6", "12.5")).toBeNull();
  });
});

describe("dashboardBuckets", () => {
  it("shows days up to a month and Mondays beyond it", () => {
    const days = dashboardBuckets("2026-12-11", 7);
    expect(days).toMatchObject({ unit: "day", from: "2026-12-05" });
    expect(days.buckets).toHaveLength(7);
    expect(days.buckets.at(-1)).toBe("2026-12-11");

    const weeks = dashboardBuckets("2026-12-11", 90);
    expect(weeks.unit).toBe("week");
    expect(weeks.from).toBe("2026-09-07");
    expect(
      weeks.buckets.every(
        (day) => new Date(`${day}T00:00:00Z`).getUTCDay() === 1,
      ),
    ).toBe(true);
    expect(weeks.buckets.at(-1)).toBe("2026-12-07");
  });
});

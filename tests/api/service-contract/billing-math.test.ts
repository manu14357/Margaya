import { describe, expect, it } from "vitest";
import {
  billingDay,
  contractValue,
  feePeriod,
  plannedPeriods,
  shiftMonths,
} from "../../../apps/api/src/service-contract/billing-math";

describe("contract fee periods", () => {
  it("moves by months and keeps to the month's last day", () => {
    expect(shiftMonths("2026-01-15", 1)).toBe("2026-02-15");
    expect(shiftMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(shiftMonths("2028-01-31", 1)).toBe("2028-02-29");
    expect(shiftMonths("2026-11-30", 3)).toBe("2027-02-28");
    expect(shiftMonths("2026-12-01", 12)).toBe("2027-12-01");
  });

  it("ends a period the day before the next starts", () => {
    expect(feePeriod("2026-01-01", "monthly")).toEqual({
      periodStart: "2026-01-01",
      periodEnd: "2026-01-31",
    });
    expect(feePeriod("2026-02-15", "quarterly")).toEqual({
      periodStart: "2026-02-15",
      periodEnd: "2026-05-14",
    });
    expect(feePeriod("2026-03-01", "yearly").periodEnd).toBe("2027-02-28");
  });

  it("plans the periods left before the end", () => {
    expect(plannedPeriods("2026-10-01", "monthly", "2026-12-31", 12)).toEqual([
      { periodStart: "2026-10-01", periodEnd: "2026-10-31" },
      { periodStart: "2026-11-01", periodEnd: "2026-11-30" },
      { periodStart: "2026-12-01", periodEnd: "2026-12-31" },
    ]);
    expect(plannedPeriods("2027-01-01", "monthly", "2026-12-31", 12)).toEqual(
      [],
    );
    expect(plannedPeriods("2026-01-01", "quarterly", null, 2)).toHaveLength(2);
  });

  it("values the contract at one fee per period", () => {
    expect(contractValue("100", "monthly", "2026-01-01", "2026-12-31")).toBe(
      "1200",
    );
    expect(
      contractValue("250.5", "quarterly", "2026-01-01", "2026-12-31"),
    ).toBe("1002");
    // A period that starts before the end counts whole.
    expect(contractValue("100", "monthly", "2026-01-01", "2026-03-10")).toBe(
      "300",
    );
    expect(contractValue("100", "yearly", "2026-01-01", null)).toBeNull();
  });

  it("comes back to the 31st after a short month", () => {
    const starts = (next: string, on: number) =>
      plannedPeriods(next, "monthly", null, 4, on).map(
        ({ periodStart }) => periodStart,
      );
    expect(starts("2026-01-31", 31)).toEqual([
      "2026-01-31",
      "2026-02-28",
      "2026-03-31",
      "2026-04-30",
    ]);
    const startsOn = "2026-01-31";
    expect(billingDay("2026-02-28", { startsOn, billed: ["2026-01-31"] })).toBe(
      31,
    );
    expect(billingDay("2026-02-28", { startsOn, billed: [] })).toBe(31);
    // Billed on the 28th from the first period on: it stays the 28th.
    expect(billingDay("2026-02-28", { startsOn, billed: ["2026-01-28"] })).toBe(
      28,
    );
    expect(billingDay("2026-03-15", { startsOn, billed: ["2026-01-31"] })).toBe(
      15,
    );
  });

  it("counts twelve monthly fees in a year that starts on a 31st", () => {
    expect(contractValue("100", "monthly", "2026-01-31", "2027-01-30")).toBe(
      "1200",
    );
  });
});

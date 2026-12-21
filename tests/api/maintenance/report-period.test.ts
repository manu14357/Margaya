import { describe, expect, it } from "vitest";
import { reportPeriod } from "../../../apps/api/src/maintenance/report-period";
import { kpiQuery, oeeQuery } from "../../../apps/api/src/maintenance/schema";

const TODAY = "2026-12-15";

describe("the period of a maintenance report", () => {
  it("is the last 30 days by default, and those up to a given day", () => {
    expect(reportPeriod({}, TODAY)).toEqual({ from: "2026-11-16", to: TODAY });
    expect(reportPeriod({ to: "2026-03-01" }, TODAY).from).toBe("2026-01-31");
  });

  it("takes two years and refuses a day more, also counted up to today", () => {
    const two = { from: "2024-12-15", to: TODAY };
    expect(reportPeriod(two, TODAY)).toEqual(two);
    for (const from of ["2024-12-14", "2000-01-01"]) {
      expect(() => reportPeriod({ from }, TODAY)).toThrow(/at most 2 years/);
    }
  });

  it("refuses days that aren't real or are far off", () => {
    for (const schema of [kpiQuery, oeeQuery]) {
      for (const day of [
        "0001-01-01",
        "1999-12-31",
        "2101-01-01",
        "9999-12-31",
        "2026-02-30",
        "yesterday",
      ]) {
        expect(schema.safeParse({ from: day }).success, day).toBe(false);
        expect(schema.safeParse({ to: day }).success, day).toBe(false);
      }
      expect(schema.safeParse({ from: "2026-02-28" }).success).toBe(true);
    }
  });
});

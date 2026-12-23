import { describe, expect, it } from "vitest";
import { reportPeriodProblem } from "./report-period";

describe("reportPeriodProblem", () => {
  it("takes two years, a leap day included, and no more", () => {
    expect(reportPeriodProblem("2027-01-01", "2028-12-31")).toBeNull();
    expect(reportPeriodProblem("2026-12-31", "2028-12-31")).toBe("long");
  });

  it("refuses a year still being typed, and takes empty fields", () => {
    expect(reportPeriodProblem("0002-01-01", "2026-12-15")).toBe("year");
    expect(reportPeriodProblem("", "9999-01-01")).toBe("year");
    expect(reportPeriodProblem("", "")).toBeNull();
  });
});

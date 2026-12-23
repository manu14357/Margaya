import { describe, expect, it } from "vitest";
import { formatCostDate } from "./dates";

const now = new Date("2026-12-09T12:00:00Z");

describe("formatCostDate", () => {
  it("leaves the year out this year", () => {
    expect(formatCostDate("2026-12-01", "en-US", { now })).toBe("Dec 1");
  });

  it("shows the year for other years", () => {
    expect(formatCostDate("2025-03-31", "en-US", { now })).toBe("Mar 31, 2025");
  });

  it("always shows the year when asked", () => {
    expect(formatCostDate("2026-12-01", "en-US", { now, withYear: true })).toBe(
      "Dec 1, 2026",
    );
  });

  it("reads a calendar day as that day, whatever the zone", () => {
    // UTC midnight on Jan 1 would be Dec 31 west of Greenwich.
    expect(formatCostDate("2027-01-01", "en-US", { now })).toBe("Jan 1, 2027");
  });

  it("formats timestamps too", () => {
    expect(
      formatCostDate("2026-06-15T10:00:00.000Z", "en-US", { now }),
    ).toMatch(/^Jun 1[45]$/);
  });

  it("returns what it can't read", () => {
    expect(formatCostDate("soon", "en-US", { now })).toBe("soon");
  });
});

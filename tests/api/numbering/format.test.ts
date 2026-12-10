import { describe, expect, it } from "vitest";
import {
  counterOfNumber,
  formatSequenceNumber,
  isoWeek,
  padCounter,
  templateProblem,
  yearFollowsWeek,
  zonedDateParts,
} from "../../../apps/api/src/numbering/format";

describe("numbering format", () => {
  it("pads the counter but never cuts a longer one", () => {
    expect(padCounter(42, 4)).toBe("0042");
    expect(padCounter(123456, 4)).toBe("123456");
    expect(
      formatSequenceNumber({ prefix: "QI-", suffix: "", padding: 4 }, 10000),
    ).toBe("QI-10000");
  });

  it("finds ISO weeks across New Year", () => {
    expect(isoWeek({ year: 2027, month: 1, day: 1 })).toEqual({
      week: 53,
      year: 2026,
    });
    expect(isoWeek({ year: 2024, month: 12, day: 30 })).toEqual({
      week: 1,
      year: 2025,
    });
    expect(isoWeek({ year: 2026, month: 6, day: 9 })).toEqual({
      week: 24,
      year: 2026,
    });
  });

  it("lets the year follow the week only when no month or day is printed", () => {
    expect(yearFollowsWeek("{yyyy}-W{ww}-")).toBe(true);
    expect(yearFollowsWeek("{yyyy}{mm}-W{ww}")).toBe(false);
    expect(yearFollowsWeek("{yyyy}-")).toBe(false);
    const at = new Date("2027-01-01T12:00:00Z");
    expect(
      formatSequenceNumber(
        { prefix: "{yyyy}-W{ww}-", suffix: "", padding: 3 },
        5,
        { at, timeZone: "UTC" },
      ),
    ).toBe("2026-W53-005");
    expect(
      formatSequenceNumber(
        { prefix: "{yy}{mm}{dd}-", suffix: "", padding: 3 },
        5,
        { at, timeZone: "UTC" },
      ),
    ).toBe("270101-005");
  });

  it("fills dates in the workspace time zone", () => {
    const at = new Date("2026-12-31T23:30:00Z");
    expect(zonedDateParts(at, "UTC")).toEqual({
      year: 2026,
      month: 12,
      day: 31,
    });
    expect(zonedDateParts(at, "Asia/Kolkata")).toEqual({
      year: 2027,
      month: 1,
      day: 1,
    });
    // An unknown zone falls back to UTC rather than failing the save.
    expect(zonedDateParts(at, "Not/AZone").year).toBe(2026);
  });

  it("fills {site} and the suffix", () => {
    expect(
      formatSequenceNumber(
        { prefix: "{site}-", suffix: "/{yyyy}", padding: 2 },
        7,
        {
          at: new Date("2026-06-09T00:00:00Z"),
          timeZone: "UTC",
          siteCode: "P1",
        },
      ),
    ).toBe("P1-07/2026");
  });

  it("refuses unknown tokens, stray braces and long templates", () => {
    expect(templateProblem("MO-{yyyy}-")).toBeNull();
    expect(templateProblem("MO-{year}-")).not.toBeNull();
    expect(templateProblem("MO-{")).not.toBeNull();
    expect(templateProblem("x".repeat(33))).not.toBeNull();
  });

  it("reads the counter back out of a typed number", () => {
    const format = { prefix: "QI-", suffix: "", padding: 4 };
    expect(counterOfNumber(format, "QI-0042")).toBe(42);
    expect(counterOfNumber(format, "qi-123456")).toBe(123456);
    // Fewer digits than the padding is not this sequence's shape.
    expect(counterOfNumber(format, "QI-42")).toBeNull();
    expect(counterOfNumber(format, "GA-0042")).toBeNull();
    expect(
      counterOfNumber(
        { prefix: "MO-{yyyy}-", suffix: "", padding: 4 },
        "MO-2026-0107",
      ),
    ).toBe(107);
  });
});

import { describe, expect, it } from "vitest";
import { readingRows } from "./gauge-readings";
import { dayToIso, readQuantity, shortDate } from "./quality-states";
import { isPastDue } from "./quality-ui";

const now = new Date(2026, 11, 9, 15, 0);

describe("shortDate", () => {
  it("leaves the year out in the current year", () => {
    expect(shortDate(new Date(2026, 2, 4), "en-US", now)).not.toContain("2026");
  });

  it("shows the year for another year", () => {
    expect(shortDate(new Date(2027, 5, 7), "en-US", now)).toContain("2027");
    expect(shortDate(new Date(2025, 0, 2), "en-US", now)).toContain("2025");
  });

  it("returns a dash for empty or invalid values", () => {
    expect(shortDate(null, "en-US", now)).toBe("–");
    expect(shortDate("", "en-US", now)).toBe("–");
    expect(shortDate("not a date", "en-US", now)).toBe("–");
  });
});

describe("readQuantity", () => {
  it("takes a decimal point or a decimal comma", () => {
    expect(readQuantity("6.5")).toBe(6.5);
    expect(readQuantity(" 6,5 ")).toBe(6.5);
  });

  it("reads an empty field as none and anything else as a mistake", () => {
    expect(readQuantity("  ")).toBeNull();
    expect(readQuantity("-1")).toBeUndefined();
    expect(readQuantity("six")).toBeUndefined();
  });
});

describe("dayToIso", () => {
  it("means the picked day in local time", () => {
    const date = new Date(dayToIso("2026-12-08"));
    expect([date.getFullYear(), date.getMonth(), date.getDate()]).toEqual([
      2026, 11, 8,
    ]);
    expect(date.getHours()).toBe(0);
  });
});

describe("isPastDue", () => {
  it("is false for today and later", () => {
    expect(isPastDue(new Date(2026, 11, 9, 8, 0), now)).toBe(false);
    expect(isPastDue(new Date(2026, 11, 10), now)).toBe(false);
  });

  it("is true before today", () => {
    expect(isPastDue(new Date(2026, 11, 8, 23, 59), now)).toBe(true);
  });

  it("is false without a valid date", () => {
    expect(isPastDue(null, now)).toBe(false);
    expect(isPastDue("nope", now)).toBe(false);
  });
});

describe("readingRows", () => {
  it("pairs as-found and as-left readings by point and unit", () => {
    expect(
      readingRows({
        asFound: [
          { label: "12 mm", nominal: 12, reading: 12.002, unit: "mm" },
          { label: "15 mm", nominal: 15, reading: 15.01, unit: "mm" },
        ],
        asLeft: [
          { label: "12 mm", nominal: null, reading: 12, unit: "mm" },
          { label: "20 mm", nominal: 20, reading: 20, unit: "mm" },
        ],
      } as Parameters<typeof readingRows>[0]),
    ).toEqual([
      { label: "12 mm", nominal: 12, found: 12.002, left: 12, unit: "mm" },
      { label: "15 mm", nominal: 15, found: 15.01, left: null, unit: "mm" },
      { label: "20 mm", nominal: 20, found: null, left: 20, unit: "mm" },
    ]);
  });
});

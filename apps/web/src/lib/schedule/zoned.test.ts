import { describe, expect, it } from "vitest";
import {
  addDays,
  dayOf,
  daysBetween,
  fromZonedInput,
  instantAt,
  isDay,
  startOfDay,
  startOfWeek,
  toZonedInput,
  weekdayOf,
} from "./zoned";

const BERLIN = "Europe/Berlin";
const iso = (instant: number) => new Date(instant).toISOString();

describe("days in the plan's time zone", () => {
  it("names the day of an instant there, not here", () => {
    const late = Date.parse("2026-12-11T23:30:00Z");
    expect(dayOf(late, BERLIN)).toBe("2026-12-12");
    expect(dayOf(late, "America/New_York")).toBe("2026-12-11");
    expect(dayOf(late, "Asia/Kolkata")).toBe("2026-12-12");
  });

  it("starts a day at its own midnight, also when the clock changes", () => {
    expect(iso(startOfDay("2026-12-12", BERLIN))).toBe(
      "2026-12-11T23:00:00.000Z",
    );
    const spring = startOfDay("2026-03-30", BERLIN);
    expect((spring - startOfDay("2026-03-29", BERLIN)) / 3_600_000).toBe(23);
    const autumn = startOfDay("2026-10-26", BERLIN);
    expect((autumn - startOfDay("2026-10-25", BERLIN)) / 3_600_000).toBe(25);
  });

  it("moves a skipped time forward and takes a repeated one the first time", () => {
    expect(iso(instantAt("2026-03-29", 150, BERLIN))).toBe(
      "2026-03-29T01:30:00.000Z",
    );
    expect(iso(instantAt("2026-10-25", 150, BERLIN))).toBe(
      "2026-10-25T00:30:00.000Z",
    );
  });

  it("counts days and weeks", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(daysBetween("2026-12-30", "2027-01-02")).toBe(3);
    expect(weekdayOf("2026-12-11")).toBe(5);
    expect(startOfWeek("2026-12-11", 1)).toBe("2026-12-07");
    expect(startOfWeek("2026-12-11", 0)).toBe("2026-12-06");
    expect(startOfWeek("2026-12-11", 6)).toBe("2026-12-05");
  });

  it("knows a day from something else", () => {
    expect(isDay("2026-02-28")).toBe(true);
    expect(isDay("2026-02-30")).toBe(false);
    expect(isDay("soon")).toBe(false);
    expect(isDay(undefined)).toBe(false);
  });

  it("goes through a date and time field and back", () => {
    const at = "2026-12-11T09:45:00.000Z";
    expect(toZonedInput(at, "Asia/Kolkata")).toBe("2026-12-11T15:15");
    expect(fromZonedInput("2026-12-11T15:15", "Asia/Kolkata")).toBe(at);
    expect(toZonedInput(null, BERLIN)).toBe("");
    expect(fromZonedInput("", BERLIN)).toBeNull();
  });
});

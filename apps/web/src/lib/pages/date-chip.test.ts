import { describe, expect, it } from "vitest";
import {
  calendarDayToDate,
  dayFromToday,
  formatCalendarDay,
  formatCalendarDayLong,
  toCalendarDay,
} from "./date-chip";

describe("date chip days", () => {
  const now = new Date(2026, 10, 30, 23, 30); // Nov 30, 2026, local time

  it("counts days from today in local time, across months", () => {
    expect(dayFromToday(0, now)).toBe("2026-11-30");
    expect(dayFromToday(1, now)).toBe("2026-12-01");
    expect(dayFromToday(-1, now)).toBe("2026-11-29");
  });

  it("reads stored days back as local midnight", () => {
    const date = calendarDayToDate("2026-02-28");
    expect(date && toCalendarDay(date)).toBe("2026-02-28");
    expect(calendarDayToDate("2026-02-30")).toBeNull();
    expect(calendarDayToDate("soon")).toBeNull();
  });

  it("formats in the reader's locale", () => {
    expect(formatCalendarDay("2026-11-27", "en-US")).toBe("Nov 27, 2026");
    expect(formatCalendarDay("2026-11-27", "de-DE")).toBe("27. Nov. 2026");
    expect(formatCalendarDayLong("2026-11-27", "en-US")).toBe(
      "Friday, November 27, 2026",
    );
    expect(formatCalendarDay("bad", "en-US")).toBe("bad");
  });
});

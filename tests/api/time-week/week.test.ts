import { describe, expect, it } from "vitest";
import {
  daysOfWeek,
  isMonday,
  mondayOf,
  weekOf,
  weekRange,
} from "../../../apps/api/src/time-week/week";

describe("weeks", () => {
  it("run from Monday to Sunday, over a year's end too", () => {
    expect(mondayOf("2026-03-02")).toBe("2026-03-02");
    expect(mondayOf("2026-03-08")).toBe("2026-03-02");
    expect(mondayOf("2027-01-01")).toBe("2026-12-28");
    expect(daysOfWeek("2026-12-28").at(-1)).toBe("2027-01-03");
  });

  it("start on a real Monday", () => {
    expect(isMonday("2026-03-02")).toBe(true);
    expect(isMonday("2026-03-03")).toBe(false);
    expect(isMonday("2026-02-31")).toBe(false);
    expect(isMonday("next week")).toBe(false);
  });

  it("belong to the workspace's time zone", () => {
    const sunday = new Date("2026-03-01T18:30:00Z");
    expect(weekOf(sunday, "UTC")).toBe("2026-02-23");
    expect(weekOf(sunday, "Asia/Kolkata")).toBe("2026-03-02");
  });

  it("are an hour shorter when the clock goes forward", () => {
    const hours = (weekStart: string, timezone: string) => {
      const { from, until } = weekRange(weekStart, timezone);
      return (until.getTime() - from.getTime()) / 3_600_000;
    };
    expect(hours("2026-03-23", "Europe/Berlin")).toBe(167);
    expect(hours("2026-10-19", "Europe/Berlin")).toBe(169);
    expect(hours("2026-03-23", "UTC")).toBe(168);
  });
});

import { describe, expect, it } from "vitest";
import { addDays, dayLoad, isDay, today, weekStart } from "./dispatch-days";

describe("the dispatch board's days", () => {
  it("counts calendar days, across months and years", () => {
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(addDays("2026-03-29", 1)).toBe("2026-03-30");
  });

  it("starts a week on Monday", () => {
    expect(weekStart("2026-12-12")).toBe("2026-12-07");
    expect(weekStart("2026-12-07")).toBe("2026-12-07");
    expect(weekStart("2026-12-13")).toBe("2026-12-07");
  });

  it("knows a day from anything else in the address", () => {
    expect(isDay("2026-12-12")).toBe(true);
    expect(isDay("2026-13-45")).toBe(false);
    expect(isDay("tomorrow")).toBe(false);
    expect(isDay(undefined)).toBe(false);
    expect(today(new Date(2026, 0, 5, 23, 30))).toBe("2026-01-05");
  });

  it("warns only when more than one visit fills more than the day", () => {
    expect(dayLoad([{ hours: "10" }], "8")).toEqual({ hours: 10, over: false });
    expect(dayLoad([{ hours: "4" }, { hours: "4" }], "8").over).toBe(false);
    expect(dayLoad([{ hours: "4" }, { hours: "4.5" }], "8")).toEqual({
      hours: 8.5,
      over: true,
    });
    expect(dayLoad([], "8")).toEqual({ hours: 0, over: false });
  });
});

import { describe, expect, it } from "vitest";
import { formatDate } from "./format";
import {
  daysOfWeek,
  mondayIn,
  readHours,
  shiftSpanText,
  shiftTimeText,
  thisMonday,
  typeHours,
} from "./hours";

describe("weeks", () => {
  it("start on the Monday of any day in them", () => {
    expect(mondayIn("2026-03-08")).toBe("2026-03-02");
    expect(daysOfWeek("2026-03-02").at(-1)).toBe("2026-03-08");
    const now = Date.parse("2026-03-01T20:00:00Z");
    expect(thisMonday(now, "UTC")).toBe("2026-02-23");
    expect(thisMonday(now, "Asia/Kolkata")).toBe("2026-03-02");
  });

  it("fall back to this week for an address nobody can read", () => {
    const now = Date.parse("2026-03-04T12:00:00Z");
    for (const day of [undefined, "", "2026-02-31", "soon"]) {
      expect(mondayIn(day, now)).toBe("2026-03-02");
    }
  });
});

describe("typed hours", () => {
  it("may be nothing at all, unlike a logged entry", () => {
    expect(readHours("0")).toBe(0);
    expect(readHours("0h")).toBe(0);
    expect(readHours("")).toBeNull();
    expect(readHours("1h 30m")).toBe(5400);
    expect(readHours("25h")).toBeNull();
  });

  it("read back the way they are written", () => {
    for (const seconds of [0, 1800, 3600, 5400, 86_400]) {
      expect(readHours(typeHours(seconds))).toBe(seconds);
    }
  });
});

describe("a shift's times", () => {
  it("are written like the clock times next to them", () => {
    const clock = (at: string) =>
      formatDate(at, { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
    expect(shiftTimeText("14:05")).toBe(clock("2026-03-03T14:05:00Z"));
    expect(shiftSpanText("06:00", "14:00")).toBe(
      `${clock("2026-03-03T06:00:00Z")} – ${clock("2026-03-03T14:00:00Z")}`,
    );
    expect(shiftTimeText("")).toBe("");
  });
});

import { describe, expect, it } from "vitest";
import {
  daysOfWeek,
  mondayIn,
  readHours,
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

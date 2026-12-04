import { describe, expect, it } from "vitest";
import {
  calendarDays,
  dayIn,
  dwellMs,
  followSlide,
  formatClock,
  formatTileValue,
  MIN_DWELL_MS,
  nextPosition,
} from "./rotation";

const slides = [
  { index: 0, dwellSeconds: 30 },
  { index: 1, dwellSeconds: 20 },
  { index: 2, dwellSeconds: 60 },
];

describe("nextPosition", () => {
  it("advances and wraps round", () => {
    expect(nextPosition(0, 3)).toBe(1);
    expect(nextPosition(2, 3)).toBe(0);
  });

  it("stays at the start with no slides", () => {
    expect(nextPosition(4, 0)).toBe(0);
  });
});

describe("followSlide", () => {
  it("keeps the shown slide when the list is reordered", () => {
    const reordered = [slides[2], slides[0], slides[1]].filter(
      (slide) => slide !== undefined,
    );
    expect(followSlide(reordered, 0, 0)).toBe(1);
  });

  it("falls back to the same position when the shown slide is gone", () => {
    expect(
      followSlide(
        [slides[0], slides[2]].flatMap((s) => s ?? []),
        1,
        1,
      ),
    ).toBe(1);
  });

  it("falls back to the first slide when the position is out of range", () => {
    expect(
      followSlide(
        [slides[0]].flatMap((s) => s ?? []),
        2,
        2,
      ),
    ).toBe(0);
    expect(followSlide([], 1, 1)).toBe(0);
  });
});

describe("dwellMs", () => {
  it("uses the slide's dwell time", () => {
    expect(dwellMs(slides[1])).toBe(20_000);
  });

  it("never goes below the floor", () => {
    expect(dwellMs({ index: 0, dwellSeconds: 1 })).toBe(MIN_DWELL_MS);
    expect(dwellMs(undefined)).toBe(MIN_DWELL_MS);
  });
});

describe("formatClock", () => {
  const instant = new Date("2026-12-04T13:05:00Z");

  it("shows the time in the wallboard's zone", () => {
    expect(formatClock(instant, "UTC", "en-GB")).toBe("13:05");
    expect(formatClock(instant, "Asia/Kolkata", "en-GB")).toBe("18:35");
  });

  it("falls back to the device zone for an unknown zone", () => {
    expect(formatClock(instant, "Not/AZone", "en-GB")).toMatch(/^\d{2}:\d{2}$/);
  });
});

describe("calendarDays", () => {
  it("lists days across a month end", () => {
    expect(calendarDays("2026-11-29", 4)).toEqual([
      "2026-11-29",
      "2026-11-30",
      "2026-12-01",
      "2026-12-02",
    ]);
  });

  it("gives nothing for a bad date", () => {
    expect(calendarDays("soon", 3)).toEqual([]);
  });
});

describe("dayIn", () => {
  it("reads the day in the zone", () => {
    expect(dayIn("2026-12-04T22:30:00Z", "UTC")).toBe("2026-12-04");
    expect(dayIn("2026-12-04T22:30:00Z", "Asia/Kolkata")).toBe("2026-12-05");
  });
});

describe("formatTileValue", () => {
  it("shows whole numbers plainly and others with one decimal", () => {
    expect(formatTileValue(1200, "en-US")).toBe("1,200");
    expect(formatTileValue(97.25, "en-US")).toBe("97.3");
  });

  it("shows a dash for no value", () => {
    expect(formatTileValue(null)).toBe("–");
  });
});

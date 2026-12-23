import { describe, expect, it } from "vitest";
import {
  closedSpans,
  hourTicks,
  mergeSpans,
  nextBar,
  place,
  type Span,
  scrollTo,
  stack,
  timelineScale,
  xOf,
} from "./timeline";

const at = (value: string) => Date.parse(value);
const span = (start: string, end: string): Span => ({
  start: at(start),
  end: at(end),
});

describe("timelineScale", () => {
  it("starts weeks on the first day of the week and knows its neighbours", () => {
    const scale = timelineScale("2026-12-11", "week", "UTC", 1);
    expect(scale.days[0]?.day).toBe("2026-12-07");
    expect(scale.days).toHaveLength(28);
    expect(scale.previous).toBe("2026-11-23");
    expect(scale.next).toBe("2026-12-21");
  });

  it("starts the day view on the day itself", () => {
    const scale = timelineScale("2026-12-11", "day", "UTC", 1);
    expect(scale.days.map(({ day }) => day)).toEqual([
      "2026-12-11",
      "2026-12-12",
      "2026-12-13",
      "2026-12-14",
      "2026-12-15",
    ]);
  });

  it("gives a day of 23 hours a narrower column and loses no pixel", () => {
    const scale = timelineScale("2026-03-27", "day", "Europe/Berlin", 1);
    const widths = scale.days.map(({ width }) => Math.round(width));
    expect(widths).toEqual([1152, 1152, 1104, 1152, 1152]);
    const last = scale.days.at(-1);
    expect((last?.left ?? 0) + (last?.width ?? 0)).toBeCloseTo(scale.width);
  });
});

describe("place", () => {
  const scale = timelineScale("2026-12-07", "week", "UTC", 1);

  it("puts a span where its time is", () => {
    const bar = place(span("2026-12-08T00:00Z", "2026-12-08T12:00Z"), scale);
    expect(bar).toEqual({ left: 140, width: 70 });
  });

  it("cuts what reaches past the window, and drops what is outside", () => {
    expect(
      place(span("2026-12-01T00:00Z", "2026-12-08T00:00Z"), scale),
    ).toEqual({ left: 0, width: 140 });
    expect(
      place(span("2026-12-01T00:00Z", "2026-12-07T00:00Z"), scale),
    ).toBeNull();
    expect(
      place(span("2027-01-04T00:00Z", "2027-01-05T00:00Z"), scale),
    ).toBeNull();
  });
});

describe("closedSpans", () => {
  const shift = (day: string) => span(`${day}T08:00Z`, `${day}T16:00Z`);

  it("is the time between the windows, with the ends of the track", () => {
    const scale = timelineScale("2026-12-07", "day", "UTC", 1);
    const closed = closedSpans(
      [shift("2026-12-07"), shift("2026-12-08")],
      scale,
    );
    expect(closed).toEqual([
      span("2026-12-07T00:00Z", "2026-12-07T08:00Z"),
      span("2026-12-07T16:00Z", "2026-12-08T08:00Z"),
      span("2026-12-08T16:00Z", "2026-12-12T00:00Z"),
    ]);
  });

  it("shades only whole closed days when days are narrow", () => {
    const scale = timelineScale("2026-12-07", "month", "UTC", 1);
    const open = scale.days
      .map(({ day }) => day)
      .filter((day) => ![0, 6].includes(new Date(day).getUTCDay()))
      .map(shift);
    const closed = closedSpans(open, scale);
    expect(closed[0]).toEqual(span("2026-12-12T00:00Z", "2026-12-14T00:00Z"));
    expect(closed).toHaveLength(13);
  });

  it("is everything where nothing is ever open, and nothing round the clock", () => {
    const scale = timelineScale("2026-12-07", "week", "UTC", 1);
    const all = { start: scale.from, end: scale.to };
    expect(closedSpans([], scale)).toEqual([all]);
    expect(closedSpans([all], scale)).toEqual([]);
  });

  it("joins windows that touch", () => {
    expect(
      mergeSpans([
        { start: 5, end: 9 },
        { start: 0, end: 5 },
        { start: 12, end: 12 },
        { start: 20, end: 30 },
        { start: 21, end: 22 },
      ]),
    ).toEqual([
      { start: 0, end: 9 },
      { start: 20, end: 30 },
    ]);
  });
});

describe("hourTicks", () => {
  it("marks every second hour of the day view only", () => {
    const day = timelineScale("2026-12-07", "day", "UTC", 1);
    expect(hourTicks(day).slice(0, 3)).toMatchObject([
      { hour: 0, left: 0 },
      { hour: 2, left: 96 },
      { hour: 4, left: 192 },
    ]);
    expect(hourTicks(timelineScale("2026-12-07", "week", "UTC", 1))).toEqual(
      [],
    );
  });

  it("follows the wall clock over a change", () => {
    const scale = timelineScale("2026-03-29", "day", "Europe/Berlin", 1);
    const first = hourTicks(scale).filter(({ left }) => left < 1104);
    expect(first.map(({ hour }) => hour)).toEqual([
      0, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22,
    ]);
  });
});

describe("stack", () => {
  it("keeps bars that follow each other in one row", () => {
    expect(
      stack([
        { start: 0, end: 5 },
        { start: 5, end: 9 },
      ]),
    ).toEqual({ rows: 1, row: [0, 0] });
  });

  it("opens a row for what overlaps and fills rows that are free again", () => {
    expect(
      stack([
        { start: 4, end: 8 },
        { start: 0, end: 5 },
        { start: 6, end: 9 },
      ]),
    ).toEqual({ rows: 2, row: [1, 0, 0] });
  });

  it("leaves room for the smallest bar", () => {
    const short = [
      { start: 0, end: 1 },
      { start: 2, end: 3 },
    ];
    expect(stack(short).rows).toBe(1);
    expect(stack(short, 5).rows).toBe(2);
  });

  it("has one empty row for nothing", () => {
    expect(stack([])).toEqual({ rows: 1, row: [] });
  });
});

describe("scrollTo", () => {
  const scale = timelineScale("2026-12-07", "week", "UTC", 1);

  it("shows a little of what came before", () => {
    const now = at("2026-12-17T00:00Z");
    expect(scrollTo(now, scale, 800)).toBe(xOf(now, scale) - 200);
  });

  it("stays inside the track", () => {
    expect(scrollTo(scale.from, scale, 800)).toBe(0);
    expect(scrollTo(scale.to, scale, 800)).toBe(scale.width - 800);
    expect(scrollTo(scale.to, scale, 9000)).toBe(0);
  });
});

describe("nextBar", () => {
  const lanes = [
    [
      { id: "a", start: 0, end: 4 },
      { id: "b", start: 10, end: 14 },
    ],
    [],
    [
      { id: "d", start: 12, end: 20 },
      { id: "c", start: 1, end: 3 },
    ],
  ];

  it("goes along a lane in the order of time", () => {
    expect(nextBar(lanes, "a", "ArrowRight")).toBe("b");
    expect(nextBar(lanes, "b", "ArrowRight")).toBeNull();
    expect(nextBar(lanes, "d", "ArrowLeft")).toBe("c");
    expect(nextBar(lanes, "c", "End")).toBe("d");
    expect(nextBar(lanes, "b", "Home")).toBe("a");
  });

  it("goes to the nearest bar of the next lane that has one", () => {
    expect(nextBar(lanes, "b", "ArrowDown")).toBe("d");
    expect(nextBar(lanes, "a", "ArrowDown")).toBe("c");
    expect(nextBar(lanes, "d", "ArrowUp")).toBe("b");
    expect(nextBar(lanes, "a", "ArrowUp")).toBeNull();
  });

  it("does nothing for other keys and unknown bars", () => {
    expect(nextBar(lanes, "a", "Enter")).toBeNull();
    expect(nextBar(lanes, "x", "ArrowRight")).toBeNull();
  });
});

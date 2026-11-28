import {
  createDatabase,
  type DatabaseData,
  newProperty,
  normalizeDatabase,
} from "@margaya/editor-schema";
import { describe, expect, it } from "vitest";
import {
  addDays,
  calendarEntries,
  daysBetween,
  draggedSpan,
  weekSegments,
} from "./calendar";

const LABELS = {
  name: "Name",
  status: "Status",
  statusOptions: ["To do", "Doing", "Done"] as [string, string, string],
  date: "Date",
  view: "Calendar",
};

function withRows(cells: Record<string, string | null>[]): DatabaseData {
  const base = createDatabase("calendar", LABELS);
  const start = base.views[0]?.dateProperty ?? "";
  return normalizeDatabase({
    ...base,
    properties: [...base.properties, newProperty("date", "End", 9, "end")],
    rows: cells.map((row, index) => ({
      id: `r${index}`,
      position: index + 1,
      createdAt: "2026-01-01T00:00:00.000Z",
      cells: { [start]: row.start, end: row.end },
    })),
    views: [{ ...base.views[0], endDateProperty: "end" }],
  });
}

const WEEK = [
  "2026-03-02",
  "2026-03-03",
  "2026-03-04",
  "2026-03-05",
  "2026-03-06",
  "2026-03-07",
  "2026-03-08",
];

describe("day arithmetic", () => {
  it("adds days across months and years", () => {
    expect(addDays("2026-01-31", 1)).toBe("2026-02-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(daysBetween("2026-03-29", "2026-04-02")).toBe(4);
    expect(daysBetween("2026-04-02", "2026-03-29")).toBe(-4);
  });
});

describe("calendarEntries", () => {
  it("spans start to end, and falls back to one day", () => {
    const data = withRows([
      { start: "2026-03-03", end: "2026-03-05" },
      { start: "2026-03-04", end: null },
      { start: "2026-03-06", end: "2026-03-01" },
      { start: null, end: "2026-03-01" },
    ]);
    const entries = calendarEntries(data, data.rows, data.views[0] as never);
    expect(entries.map((e) => [e.row.id, e.start, e.end, e.hasEnd])).toEqual([
      ["r0", "2026-03-03", "2026-03-05", true],
      ["r1", "2026-03-04", "2026-03-04", false],
      ["r2", "2026-03-06", "2026-03-06", true],
    ]);
  });

  it("shows one-day entries when the view has no end date", () => {
    const data = withRows([{ start: "2026-03-03", end: "2026-03-05" }]);
    const view = { ...data.views[0], endDateProperty: null };
    const [entry] = calendarEntries(data, data.rows, view as never);
    expect(entry?.end).toBe("2026-03-03");
  });
});

describe("weekSegments", () => {
  it("lays bars on lines without overlap, longest first", () => {
    const data = withRows([
      { start: "2026-03-04", end: "2026-03-04" },
      { start: "2026-03-02", end: "2026-03-05" },
      { start: "2026-03-05", end: "2026-03-07" },
      { start: "2026-03-06", end: "2026-03-06" },
    ]);
    const entries = calendarEntries(data, data.rows, data.views[0] as never);
    const { segments, lanes } = weekSegments(WEEK, entries);
    const byRow = Object.fromEntries(
      segments.map((s) => [
        s.entry.row.id,
        [s.startColumn, s.endColumn, s.lane],
      ]),
    );
    expect(byRow).toEqual({
      r1: [0, 3, 0],
      r0: [2, 2, 1],
      r2: [3, 5, 1],
      r3: [4, 4, 0],
    });
    expect(lanes).toBe(2);
  });

  it("cuts bars at the week's edges and marks them as continuing", () => {
    const data = withRows([{ start: "2026-02-27", end: "2026-03-10" }]);
    const entries = calendarEntries(data, data.rows, data.views[0] as never);
    const [segment] = weekSegments(WEEK, entries).segments;
    expect(segment).toMatchObject({
      startColumn: 0,
      endColumn: 6,
      continuesBefore: true,
      continuesAfter: true,
    });
    expect(weekSegments(WEEK, []).lanes).toBe(0);
  });
});

describe("draggedSpan", () => {
  const entry = { start: "2026-03-03", end: "2026-03-05" };

  it("moves both ends by the days between pick-up and drop", () => {
    expect(draggedSpan(entry, "move", "2026-03-04", "2026-03-10")).toEqual({
      start: "2026-03-09",
      end: "2026-03-11",
    });
  });

  it("moves one edge, never past the other", () => {
    expect(draggedSpan(entry, "end", "", "2026-03-08").end).toBe("2026-03-08");
    expect(draggedSpan(entry, "end", "", "2026-03-01")).toEqual({
      start: "2026-03-03",
      end: "2026-03-03",
    });
    expect(draggedSpan(entry, "start", "", "2026-03-01").start).toBe(
      "2026-03-01",
    );
    expect(draggedSpan(entry, "start", "", "2026-03-09")).toEqual({
      start: "2026-03-05",
      end: "2026-03-05",
    });
  });
});

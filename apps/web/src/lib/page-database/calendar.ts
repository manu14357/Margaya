import {
  type DatabaseData,
  type DatabaseRow,
  type DatabaseView,
  rowValue,
} from "@margaya/editor-schema";
import { localDay } from "./query";

// The calendar view's month grid: whole weeks (Monday first by default)
// covering the month, each day with the rows dated on it.

export type CalendarDay = {
  /** `YYYY-MM-DD`. */
  day: string;
  inMonth: boolean;
  rows: DatabaseRow[];
};

/** `YYYY-MM` of a day. */
export function monthOf(day: string): string {
  return day.slice(0, 7);
}

/** The month `offset` months from `month` (`YYYY-MM`). */
export function shiftMonth(month: string, offset: number): string {
  const [year = 1970, value = 1] = month.split("-").map(Number);
  const date = new Date(year, value - 1 + offset, 1);
  return localDay(date).slice(0, 7);
}

/** The rows of each day, keyed by `YYYY-MM-DD`, from a date property. */
export function rowsByDay(
  data: DatabaseData,
  rows: DatabaseRow[],
  datePropertyId: string | null,
): Map<string, DatabaseRow[]> {
  const byDay = new Map<string, DatabaseRow[]>();
  const property = data.properties.find((p) => p.id === datePropertyId);
  if (!property) return byDay;
  for (const row of rows) {
    const value = rowValue(row, property);
    if (typeof value !== "string" || !value) continue;
    const day = /^\d{4}-\d{2}-\d{2}$/.test(value)
      ? value
      : localDay(new Date(value));
    const list = byDay.get(day);
    if (list) list.push(row);
    else byDay.set(day, [row]);
  }
  return byDay;
}

/**
 * The weeks shown for `month` (`YYYY-MM`): from the week holding the 1st to
 * the week holding the last day. `weekStart` is the first weekday (0 is
 * Sunday, 1 Monday, 6 Saturday).
 */
export function monthGrid(
  month: string,
  byDay: Map<string, DatabaseRow[]>,
  weekStart = 1,
): CalendarDay[][] {
  const [year = 1970, value = 1] = month.split("-").map(Number);
  const first = new Date(year, value - 1, 1);
  const last = new Date(year, value, 0);
  const start = new Date(first);
  start.setDate(first.getDate() - ((first.getDay() - weekStart + 7) % 7));
  const weeks: CalendarDay[][] = [];
  const cursor = new Date(start);
  while (cursor <= last || weeks.length === 0) {
    const week: CalendarDay[] = [];
    for (let index = 0; index < 7; index++) {
      const day = localDay(cursor);
      week.push({
        day,
        inMonth: cursor.getMonth() === value - 1,
        rows: byDay.get(day) ?? [],
      });
      cursor.setDate(cursor.getDate() + 1);
    }
    weeks.push(week);
  }
  return weeks;
}

// ---------------------------------------------------------------------------
// Multi-day entries: a row spans from its date to the view's end date
// (when set and not before the start), drawn as one bar per week it meets.

/** `day` (`YYYY-MM-DD`) moved by `offset` days. */
export function addDays(day: string, offset: number): string {
  const [year = 1970, month = 1, date = 1] = day.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, date + offset))
    .toISOString()
    .slice(0, 10);
}

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  const at = (day: string) => {
    const [year = 1970, month = 1, date = 1] = day.split("-").map(Number);
    return Date.UTC(year, month - 1, date);
  };
  return Math.round((at(to) - at(from)) / 86_400_000);
}

function dayOf(value: unknown): string | null {
  if (typeof value !== "string" || !value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : localDay(date);
}

export type CalendarEntry = {
  row: DatabaseRow;
  /** First day, `YYYY-MM-DD`. */
  start: string;
  /** Last day (inclusive); the start for a one-day entry. */
  end: string;
  /** The row has its own end date (not just its start). */
  hasEnd: boolean;
};

/** The dated rows of a calendar view with the days each one spans. */
export function calendarEntries(
  data: DatabaseData,
  rows: DatabaseRow[],
  view: Pick<DatabaseView, "dateProperty" | "endDateProperty">,
): CalendarEntry[] {
  const startProperty = data.properties.find((p) => p.id === view.dateProperty);
  if (!startProperty) return [];
  const endProperty =
    data.properties.find(
      (p) => p.id === view.endDateProperty && p.type === "date",
    ) ?? null;
  const entries: CalendarEntry[] = [];
  for (const row of rows) {
    const start = dayOf(rowValue(row, startProperty));
    if (!start) continue;
    const ownEnd = endProperty ? dayOf(rowValue(row, endProperty)) : null;
    const end = ownEnd && ownEnd >= start ? ownEnd : start;
    entries.push({ row, start, end, hasEnd: ownEnd !== null });
  }
  return entries;
}

export type WeekSegment = {
  entry: CalendarEntry;
  /** Columns 0–6 the bar covers in this week (inclusive). */
  startColumn: number;
  endColumn: number;
  /** The line the bar sits on, from the top of the week. */
  lane: number;
  /** The entry goes on before this week / after it. */
  continuesBefore: boolean;
  continuesAfter: boolean;
};

/**
 * The bars of one week (`days` are its seven days in order): each entry
 * that meets the week gets a bar on the first line where it fits, longer
 * and earlier entries first, so bars never overlap.
 */
export function weekSegments(
  days: string[],
  entries: CalendarEntry[],
): { segments: WeekSegment[]; lanes: number } {
  const first = days[0];
  const last = days.at(-1);
  if (!first || !last) return { segments: [], lanes: 0 };
  const meeting = entries
    .filter((entry) => entry.start <= last && entry.end >= first)
    .map((entry, order) => ({ entry, order }))
    .sort(
      (a, b) =>
        (a.entry.start < b.entry.start
          ? -1
          : a.entry.start > b.entry.start
            ? 1
            : 0) ||
        daysBetween(b.entry.start, b.entry.end) -
          daysBetween(a.entry.start, a.entry.end) ||
        a.order - b.order,
    );
  const laneEnds: number[] = [];
  const segments: WeekSegment[] = [];
  for (const { entry } of meeting) {
    const startColumn =
      entry.start < first ? 0 : Math.max(0, days.indexOf(entry.start));
    const endColumn =
      entry.end > last ? days.length - 1 : Math.max(0, days.indexOf(entry.end));
    let lane = laneEnds.findIndex((end) => end < startColumn);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(endColumn);
    } else {
      laneEnds[lane] = endColumn;
    }
    segments.push({
      entry,
      startColumn,
      endColumn,
      lane,
      continuesBefore: entry.start < first,
      continuesAfter: entry.end > last,
    });
  }
  return { segments, lanes: laneEnds.length };
}

/**
 * The days an entry covers after a drag: `move` shifts both ends by the
 * days between where it was picked up and where it was dropped; `start`
 * and `end` move one edge, never past the other.
 */
export function draggedSpan(
  entry: Pick<CalendarEntry, "start" | "end">,
  kind: "move" | "start" | "end",
  from: string,
  to: string,
): { start: string; end: string } {
  if (kind === "move") {
    const offset = daysBetween(from, to);
    return {
      start: addDays(entry.start, offset),
      end: addDays(entry.end, offset),
    };
  }
  if (kind === "start") {
    return { start: to <= entry.end ? to : entry.end, end: entry.end };
  }
  return { start: entry.start, end: to >= entry.start ? to : entry.start };
}

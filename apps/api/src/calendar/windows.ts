import { localDateTimeParts } from "../utils/zoned-date";

// Pure: turns "Monday to Friday, 08:00 to 16:00 in Berlin" into instants. A
// day of a clock change is as long as it really is, so eight hours of night
// shift are seven in spring and nine in autumn.

/** A stretch of time work can happen in; instants, never wall clock. */
export type WorkWindow = { start: Date; end: Date };

export type DayHours = {
  /** HH:MM. */
  start: string;
  /** At or before the start: the next day. */
  end: string;
  /** Taken out of the middle. */
  breakMinutes: number;
  /** 0 Sunday to 6 Saturday: the days it starts on. */
  days: readonly number[];
};

export type HoursPattern = {
  timezone: string;
  /** Around the clock; no holiday closes it. */
  alwaysOn: boolean;
  hours: readonly DayHours[];
  /** YYYY-MM-DD: nothing starts on these days. */
  closed: ReadonlySet<string>;
};

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;

const offsets = new Map<string, Map<number, number>>();
const MAX_OFFSETS = 20_000;

/** Local clock minus UTC at an instant, in ms; remembered per UTC midnight. */
function offsetAtMidnight(utcMidnight: number, timezone: string): number {
  let known = offsets.get(timezone);
  if (!known || known.size > MAX_OFFSETS) {
    known = new Map();
    offsets.set(timezone, known);
  }
  let offset = known.get(utcMidnight);
  if (offset === undefined) {
    offset = offsetAt(utcMidnight, timezone);
    known.set(utcMidnight, offset);
  }
  return offset;
}

function offsetAt(instant: number, timezone: string): number {
  const local = localDateTimeParts(new Date(instant), timezone);
  return (
    Date.UTC(
      local.year,
      local.month - 1,
      local.day,
      local.hour,
      local.minute,
      local.second,
    ) - instant
  );
}

/**
 * The instant a wall clock shows `minutes` on a day (`dayUtc`: that day's
 * midnight read as UTC). A time the clock skips is the moment it jumps to; a
 * time it shows twice is the first one.
 */
export function wallClock(
  dayUtc: number,
  minutes: number,
  timezone: string,
): number {
  const wall = dayUtc + minutes * MINUTE_MS;
  const midnight = Math.floor(wall / DAY_MS) * DAY_MS;
  const before = offsetAtMidnight(midnight - DAY_MS, timezone);
  const after = offsetAtMidnight(midnight + 2 * DAY_MS, timezone);
  // No change near: the quick way, and the usual one.
  if (before === after) return wall - before;
  const early = wall - Math.max(before, after);
  const late = wall - Math.min(before, after);
  if (early + offsetAt(early, timezone) === wall) return early;
  if (late + offsetAt(late, timezone) === wall) return late;
  // Skipped: find the jump itself between the two.
  let [low, high] = [early, late];
  while (high - low > 1000) {
    const middle = Math.floor((low + high) / 2000) * 1000;
    if (offsetAt(middle, timezone) === before) low = middle;
    else high = middle;
  }
  return high;
}

export const minutesOf = (time: string) =>
  Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

const dayUtcOf = (day: string) => Date.parse(`${day}T00:00:00Z`);
export const dayOf = (utc: number) => new Date(utc).toISOString().slice(0, 10);
export const addDays = (day: string, days: number) =>
  dayOf(dayUtcOf(day) + days * DAY_MS);

/** The calendar day an instant falls on in a zone. */
export function localDay(instant: Date, timezone: string): string {
  const { year, month, day } = localDateTimeParts(instant, timezone);
  return dayOf(Date.UTC(year, month - 1, day));
}

/** The first instant of a day in a zone. */
export const startOfDay = (day: string, timezone: string) =>
  new Date(wallClock(dayUtcOf(day), 0, timezone));

/** Sorted, and those that touch or overlap joined. */
export function joinWindows(windows: readonly WorkWindow[]): WorkWindow[] {
  const joined: WorkWindow[] = [];
  for (const window of [...windows].sort((a, b) => +a.start - +b.start)) {
    const last = joined.at(-1);
    if (last && window.start <= last.end) {
      if (window.end > last.end) last.end = window.end;
    } else {
      joined.push({ ...window });
    }
  }
  return joined;
}

/** The windows of one stretch of hours on the day it starts on. */
export function hoursOn(
  hours: Omit<DayHours, "days">,
  day: string,
  timezone: string,
): WorkWindow[] {
  const from = minutesOf(hours.start);
  let to = minutesOf(hours.end);
  if (to <= from) to += 24 * 60;
  const dayUtc = dayUtcOf(day);
  const start = wallClock(dayUtc, from, timezone);
  const end = wallClock(dayUtc, to, timezone);
  if (end <= start) return [];
  const rest = hours.breakMinutes * MINUTE_MS;
  if (rest <= 0) return [{ start: new Date(start), end: new Date(end) }];
  if (rest >= end - start) return [];
  const pause = wallClock(
    dayUtc,
    Math.round((from + to - hours.breakMinutes) / 2),
    timezone,
  );
  return [
    { start: new Date(start), end: new Date(pause) },
    { start: new Date(pause + rest), end: new Date(end) },
  ].filter((window) => window.end > window.start);
}

/** When a pattern is open inside [from, to): sorted, never overlapping. */
export function openWindows(
  pattern: HoursPattern,
  from: Date,
  to: Date,
): WorkWindow[] {
  if (from >= to) return [];
  if (pattern.alwaysOn) return [{ start: from, end: to }];
  const windows: WorkWindow[] = [];
  // A night shift of the day before reaches into the first day.
  let day = addDays(localDay(from, pattern.timezone), -1);
  const last = localDay(to, pattern.timezone);
  for (; day <= last; day = addDays(day, 1)) {
    if (pattern.closed.has(day)) continue;
    const weekday = new Date(dayUtcOf(day)).getUTCDay();
    for (const hours of pattern.hours) {
      if (!hours.days.includes(weekday)) continue;
      windows.push(...hoursOn(hours, day, pattern.timezone));
    }
  }
  return clip(joinWindows(windows), from, to);
}

export function clip(
  windows: readonly WorkWindow[],
  from: Date,
  to: Date,
): WorkWindow[] {
  return windows.flatMap((window) => {
    const start = window.start > from ? window.start : from;
    const end = window.end < to ? window.end : to;
    return start < end ? [{ start, end }] : [];
  });
}

/** What is left of sorted `windows` without the sorted `gone`. */
export function subtractWindows(
  windows: readonly WorkWindow[],
  gone: readonly WorkWindow[],
): WorkWindow[] {
  const left: WorkWindow[] = [];
  for (const window of windows) {
    let start = window.start;
    for (const cut of gone) {
      if (cut.end <= start) continue;
      if (cut.start >= window.end) break;
      if (cut.start > start) left.push({ start, end: cut.start });
      start = cut.end;
      if (start >= window.end) break;
    }
    if (start < window.end) left.push({ start, end: window.end });
  }
  return left;
}

export const minutesIn = (windows: readonly WorkWindow[]) =>
  windows.reduce((sum, { start, end }) => sum + (+end - +start), 0) / MINUTE_MS;

/** Open minutes of an ordinary week, for "40 hours a week". */
export function weekMinutes(pattern: Omit<HoursPattern, "closed">): number {
  if (pattern.alwaysOn) return 7 * 24 * 60;
  // Any week without a clock change: one in a zone that has none.
  const from = new Date("2026-06-07T00:00:00Z");
  const windows = openWindows(
    { ...pattern, timezone: "UTC", closed: new Set() },
    new Date(+from - DAY_MS),
    new Date(+from + 8 * DAY_MS),
  );
  return minutesIn(clip(windows, from, new Date(+from + 7 * DAY_MS)));
}

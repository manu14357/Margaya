import { daySpan, shiftDate } from "../utils/calendar-date";
import {
  type LocalParts,
  localDateTimeParts,
  zonedTimeToUtc,
} from "../utils/zoned-date";

// Pure recurrence math on workspace-local calendar dates ("YYYY-MM-DD").
// Occurrences count from the rule's anchor (the current instance's date), so
// an interval of 2 keeps its rhythm when the rule moves to the next task.

export const RECURRENCE_FREQUENCIES = [
  "daily",
  "weekly",
  "monthly",
  "yearly",
] as const;
export type RecurrenceFrequency = (typeof RECURRENCE_FREQUENCIES)[number];

export const RECURRENCE_TRIGGERS = ["completion", "schedule"] as const;
export type RecurrenceTrigger = (typeof RECURRENCE_TRIGGERS)[number];

/** Which of a month's weekdays: the 1st to 4th, or -1 for the last. */
export type RecurrenceMonthWeek = 1 | 2 | 3 | 4 | -1;

export const MAX_RECURRENCE_INTERVAL = 365;
export const MAX_RECURRENCE_OCCURRENCES = 1000;

/** A workspace's working weekdays (0 Sunday to 6 Saturday) and holidays. */
export type WorkCalendar = {
  workingDays: readonly number[];
  /** Workspace-local "YYYY-MM-DD" dates. */
  holidays: readonly string[];
};

export const MAX_WORKSPACE_HOLIDAYS = 500;
// No run of non-working days is longer than a week per holiday.
const MAX_MOVE_DAYS = 7 * (MAX_WORKSPACE_HOLIDAYS + 1);

export type RecurrencePattern = {
  frequency: RecurrenceFrequency;
  interval: number;
  /** Weekly: 0 Sunday to 6 Saturday; empty or null means the anchor's day. */
  weekdays: number[] | null;
  /** Monthly and yearly: 1 to 31, clamped to the month; null means the anchor's day. */
  monthDay: number | null;
  /**
   * Monthly and yearly, together with `monthWeekday`: the 1st to 4th (1 to
   * 4) or last (-1) such weekday of the month, instead of a day number.
   */
  monthWeek?: number | null;
  monthWeekday?: number | null;
  /** An occurrence on a non-working day lands on the next working day. */
  skipNonWorkingDays?: boolean;
  /** Days the current instance was moved past `anchorDate` to a working day. */
  movedDays?: number;
  anchorDate: string;
  endDate: string | null;
  maxOccurrences: number | null;
  occurrenceCount: number;
};

type YearMonthDay = { year: number; month: number; day: number };

function parse(date: string): YearMonthDay {
  const [year, month, day] = date.split("-").map(Number) as [
    number,
    number,
    number,
  ];
  return { year, month, day };
}

function format({ year, month, day }: YearMonthDay): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function daysInMonth(year: number, month: number): number {
  const date = new Date(0);
  date.setUTCFullYear(year, month, 0);
  return date.getUTCDate();
}

/** 0 Sunday to 6 Saturday. */
export function weekdayOf(date: string): number {
  const { year, month, day } = parse(date);
  const value = new Date(0);
  value.setUTCFullYear(year, month - 1, day);
  return value.getUTCDay();
}

function laterOf(a: string, b: string): string {
  return a > b ? a : b;
}

/** The day of the month's `week`-th `weekday`; week -1 is the last one. */
function weekdayInMonth(
  year: number,
  month: number,
  week: number,
  weekday: number,
): number {
  if (week < 0) {
    const last = daysInMonth(year, month);
    const lastWeekday = weekdayOf(format({ year, month, day: last }));
    return last - ((lastWeekday - weekday + 7) % 7);
  }
  const firstWeekday = weekdayOf(format({ year, month, day: 1 }));
  return 1 + ((weekday - firstWeekday + 7) % 7) + (week - 1) * 7;
}

/** The month `offset` months after the base's, on the day `dayIn` picks. */
function monthAt(
  base: YearMonthDay,
  offset: number,
  dayIn: (year: number, month: number) => number,
): string {
  const index = base.year * 12 + (base.month - 1) + offset;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  return format({ year, month, day: dayIn(year, month) });
}

type CalendarSets = { working: Set<number>; holidays: Set<string> };
const calendarSets = new WeakMap<WorkCalendar, CalendarSets>();

function setsOf(calendar: WorkCalendar): CalendarSets {
  let sets = calendarSets.get(calendar);
  if (!sets) {
    sets = {
      working: new Set(calendar.workingDays),
      holidays: new Set(calendar.holidays),
    };
    calendarSets.set(calendar, sets);
  }
  return sets;
}

export function isWorkingDay(date: string, calendar: WorkCalendar): boolean {
  const { working, holidays } = setsOf(calendar);
  return working.has(weekdayOf(date)) && !holidays.has(date);
}

/**
 * The first working day from `date` on, going forward (`step` 1) or back
 * (-1). A calendar without a working day in reach leaves the date alone.
 */
function workingDayFrom(
  date: string,
  calendar: WorkCalendar,
  step: 1 | -1,
): string {
  let day = date;
  for (let moved = 0; moved <= MAX_MOVE_DAYS; moved++) {
    if (isWorkingDay(day, calendar)) return day;
    day = shiftDate(day, step);
  }
  return date;
}

/** `date` itself on a working day, else the next working day. */
export function nextWorkingDay(date: string, calendar: WorkCalendar): string {
  return workingDayFrom(date, calendar, 1);
}

/**
 * The first occurrence of the pattern strictly after `after` (and never
 * before the anchor), ignoring the end date and the count.
 */
export function occurrenceAfter(
  pattern: Pick<
    RecurrencePattern,
    | "frequency"
    | "interval"
    | "weekdays"
    | "monthDay"
    | "monthWeek"
    | "monthWeekday"
    | "anchorDate"
  >,
  after: string,
): string {
  const interval = Math.max(1, Math.floor(pattern.interval));
  const anchor = pattern.anchorDate;

  switch (pattern.frequency) {
    case "daily": {
      const diff = daySpan(anchor, after);
      if (diff < 0) return anchor;
      return shiftDate(anchor, (Math.floor(diff / interval) + 1) * interval);
    }
    case "weekly": {
      const days = new Set(
        pattern.weekdays && pattern.weekdays.length > 0
          ? pattern.weekdays
          : [weekdayOf(anchor)],
      );
      // Weeks start on Sunday; the anchor's week is week 0.
      const anchorWeekStart = shiftDate(anchor, -weekdayOf(anchor));
      let date = shiftDate(laterOf(after, shiftDate(anchor, -1)), 1);
      // Every 7 × interval days hold at least one match.
      for (let step = 0; step <= 7 * interval + 7; step++) {
        const week = Math.floor(daySpan(anchorWeekStart, date) / 7);
        if (week % interval === 0 && days.has(weekdayOf(date))) return date;
        date = shiftDate(date, 1);
      }
      // Unreachable with a non-empty weekday set.
      return shiftDate(after, 7 * interval);
    }
    case "monthly":
    case "yearly": {
      const base = parse(anchor);
      const { monthWeek: week, monthWeekday: weekday } = pattern;
      const day = pattern.monthDay ?? base.day;
      const dayIn =
        week != null && weekday != null
          ? (year: number, month: number) =>
              weekdayInMonth(year, month, week, weekday)
          : (year: number, month: number) =>
              Math.min(day, daysInMonth(year, month));
      const step = pattern.frequency === "monthly" ? interval : 12 * interval;
      const target = parse(after);
      const monthsApart =
        (target.year - base.year) * 12 + (target.month - base.month);
      let k = Math.max(0, Math.floor(monthsApart / step) - 1);
      for (;;) {
        const date = monthAt(base, k * step, dayIn);
        if (date > after && date >= anchor) return date;
        k += 1;
      }
    }
  }
}

/** True when one more instance after the current one is allowed. */
export function withinLimits(
  pattern: Pick<
    RecurrencePattern,
    "endDate" | "maxOccurrences" | "occurrenceCount"
  >,
  date: string,
): boolean {
  if (
    pattern.maxOccurrences !== null &&
    pattern.occurrenceCount >= pattern.maxOccurrences
  ) {
    return false;
  }
  return pattern.endDate === null || date <= pattern.endDate;
}

/** One occurrence: the pattern's own date, and the day the task lands on. */
export type Occurrence = {
  /** The pattern counts on from this date. */
  date: string;
  /** `date`, or the next working day when the rule skips non-working days. */
  landsOn: string;
};

type Skipping = Pick<RecurrencePattern, "skipNonWorkingDays">;

function skips(
  pattern: Skipping,
  calendar: WorkCalendar | undefined,
): calendar is WorkCalendar {
  return Boolean(pattern.skipNonWorkingDays && calendar);
}

/** The day the current instance sits on: its occurrence date plus any move. */
function anchorLanding(
  pattern: Pick<RecurrencePattern, "anchorDate" | "movedDays">,
): string {
  return shiftDate(pattern.anchorDate, pattern.movedDays ?? 0);
}

/**
 * The first occurrence that lands strictly after `after`. With skipping, an
 * occurrence inside the run of non-working days that ends on `after` lands
 * after it too, so the search starts from the last working day; that also
 * keeps two occurrences from landing on one day.
 */
export function occurrenceLandingAfter(
  pattern: RecurrencePattern,
  after: string,
  calendar?: WorkCalendar,
): Occurrence {
  const skipping = skips(pattern, calendar);
  const from = skipping ? workingDayFrom(after, calendar, -1) : after;
  const date = occurrenceAfter(pattern, laterOf(pattern.anchorDate, from));
  return { date, landsOn: skipping ? nextWorkingDay(date, calendar) : date };
}

/**
 * The instance a completion creates: the first occurrence after both the
 * current one and today, so a late completion never creates an instance that
 * is overdue already. Null when the series has ended.
 */
export function completionOccurrence(
  pattern: RecurrencePattern,
  today: string,
  calendar?: WorkCalendar,
): Occurrence | null {
  const next = occurrenceLandingAfter(
    pattern,
    laterOf(anchorLanding(pattern), today),
    calendar,
  );
  return withinLimits(pattern, next.landsOn) ? next : null;
}

/** The schedule trigger's next instance: the occurrence after the current one. */
export function scheduledOccurrence(
  pattern: RecurrencePattern,
  calendar?: WorkCalendar,
): Occurrence | null {
  const next = occurrenceLandingAfter(
    pattern,
    anchorLanding(pattern),
    calendar,
  );
  return withinLimits(pattern, next.landsOn) ? next : null;
}

/** The date of the instance a completion creates; null once the series ended. */
export function nextOnCompletion(
  pattern: RecurrencePattern,
  today: string,
  calendar?: WorkCalendar,
): string | null {
  return completionOccurrence(pattern, today, calendar)?.landsOn ?? null;
}

/** The day the schedule creates the next instance; null once the series ended. */
export function nextScheduledRun(
  pattern: RecurrencePattern,
  calendar?: WorkCalendar,
): string | null {
  return scheduledOccurrence(pattern, calendar)?.landsOn ?? null;
}

/**
 * The instance a due scheduled run creates. Runs missed while the server was
 * down collapse into the latest occurrence that lands on or before today, so
 * a backlog never floods the board.
 */
export function scheduledTarget(
  pattern: RecurrencePattern,
  due: Occurrence,
  today: string,
  calendar?: WorkCalendar,
): Occurrence {
  let target = due;
  for (let i = 0; i < MAX_RECURRENCE_OCCURRENCES; i++) {
    const next = occurrenceLandingAfter(pattern, target.landsOn, calendar);
    if (
      next.landsOn > today ||
      (pattern.endDate !== null && next.landsOn > pattern.endDate)
    ) {
      break;
    }
    target = next;
  }
  return target;
}

/**
 * Moves a timestamp by whole calendar days in `tz`, keeping its wall-clock
 * time there (a due date at local midnight stays at local midnight across a
 * DST change).
 */
export function shiftInstantByDays(
  instant: Date,
  days: number,
  tz: string,
): Date {
  if (days === 0) return instant;
  const parts: LocalParts = localDateTimeParts(instant, tz);
  const shifted = parse(
    shiftDate(
      format({ year: parts.year, month: parts.month, day: parts.day }),
      days,
    ),
  );
  return zonedTimeToUtc(
    {
      ...parts,
      year: shifted.year,
      month: shifted.month,
      day: shifted.day,
      millisecond: instant.getUTCMilliseconds(),
    },
    tz,
  );
}

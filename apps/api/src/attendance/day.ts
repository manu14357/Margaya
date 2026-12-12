import { shiftDate } from "../utils/calendar-date";
import { localDateTimeParts } from "../utils/zoned-date";

// Pure: which day a clock-in belongs to, what was planned that day and what
// is left after the break. Nothing here changes a stored time, and nothing
// is rounded: people see hours and minutes, the seconds stay.

export type WorkShift = {
  name: string;
  /** HH:MM; an end at or before the start is the next day. */
  startTime: string;
  endTime: string;
  breakMinutes: number;
  /** 0 Sunday to 6 Saturday: the days it starts on. */
  days: readonly number[];
};

/** When one person works. Days are YYYY-MM-DD in `timezone`. */
export type Schedule = {
  timezone: string;
  shift: WorkShift | null;
  weeklyHours: number;
  /** Weekdays the workspace works, for people without a shift. */
  workingDays: readonly number[];
  /**
   * People setting "Count overtime per": the week (the default) or each day.
   * Left out, it is the week.
   */
  overtimePer?: "week" | "day";
  closed: ReadonlySet<string>;
  /** `hours` null: the whole day. */
  away: readonly { from: string; to: string; hours: number | null }[];
};

export type Stretch = { clockIn: Date; clockOut: Date | null };

const DAY_MINUTES = 24 * 60;
/** Clocking in this early still belongs to a shift of the next day. */
const EARLY_MINUTES = 120;

const minutesOf = (time: string) =>
  Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
const weekdayOf = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();

/** Minutes from start to end, across midnight when it has to be. */
function shiftMinutes(shift: WorkShift): number {
  const length = minutesOf(shift.endTime) - minutesOf(shift.startTime);
  return length > 0 ? length : length + DAY_MINUTES;
}

/**
 * The day a clock-in counts on: its own calendar day, except around
 * midnight on a shift. Coming back from the break of a night shift belongs
 * to the evening before, and arriving at 23:40 for a shift that starts at
 * midnight belongs to the next day.
 */
export function attendanceDay(
  clockIn: Date,
  schedule: Pick<Schedule, "timezone" | "shift">,
): string {
  const local = localDateTimeParts(clockIn, schedule.timezone);
  const day = [local.year, local.month, local.day]
    .map((part, index) => String(part).padStart(index === 0 ? 4 : 2, "0"))
    .join("-");
  const { shift } = schedule;
  if (!shift) return day;
  const minute = local.hour * 60 + local.minute;
  const start = minutesOf(shift.startTime);
  const starts = (on: string) => shift.days.includes(weekdayOf(on));
  const yesterday = shiftDate(day, -1);
  const overnight = minutesOf(shift.endTime) <= start;
  if (
    overnight &&
    minute < minutesOf(shift.endTime) &&
    starts(yesterday) &&
    minute < start - EARLY_MINUTES
  ) {
    return yesterday;
  }
  const tomorrow = shiftDate(day, 1);
  if (start + DAY_MINUTES - minute <= EARLY_MINUTES && starts(tomorrow)) {
    return tomorrow;
  }
  return day;
}

/** What was planned on a day, in seconds; holidays and days away taken off. */
export function plannedSeconds(day: string, schedule: Schedule): number {
  const { shift, weeklyHours, workingDays, closed, away } = schedule;
  const days = shift ? shift.days : workingDays;
  if (closed.has(day) || !days.includes(weekdayOf(day))) return 0;
  const full = shift
    ? (shiftMinutes(shift) - shift.breakMinutes) * 60
    : (weeklyHours * 3600) / days.length;
  let left = full;
  for (const absence of away) {
    if (day < absence.from || day > absence.to) continue;
    left = absence.hours === null ? 0 : left - absence.hours * 3600;
  }
  return Math.round(Math.max(0, left));
}

/** Whether the person is away on the day, and for how many hours. */
export function awayOn(day: string, schedule: Pick<Schedule, "away">) {
  const absence = schedule.away.find(
    ({ from, to }) => day >= from && day <= to,
  );
  return absence ? { hours: absence.hours } : null;
}

export type DayHours = {
  day: string;
  /** Between clocking in and out, the break taken off. */
  seconds: number;
  /** Taken off for a break nobody clocked out for. */
  breakSeconds: number;
  plannedSeconds: number;
  /** Past what was planned this day, when overtime counts per day; else 0. */
  overtimeSeconds: number;
  closed: boolean;
  away: { hours: number | null } | null;
};

function breakTakenOff(
  stretches: readonly { from: number; to: number }[],
  shift: WorkShift | null,
): number {
  const first = stretches[0];
  if (!shift || shift.breakMinutes === 0 || !first) return 0;
  const seconds = stretches.reduce((sum, { from, to }) => sum + to - from, 0);
  // Someone who worked half a shift or less had no break to take.
  if (seconds <= (shiftMinutes(shift) * 60) / 2) return 0;
  const span = Math.max(...stretches.map(({ to }) => to)) - first.from;
  // Who clocked out for the break has it off already.
  return Math.max(0, shift.breakMinutes * 60 - (span - seconds));
}

/**
 * Days of one person, with what they were there for. An entry that is still
 * open counts up to `now`, or not at all when the clock-out was forgotten:
 * nobody knows when they left.
 */
export function dayHours(input: {
  days: readonly string[];
  entries: readonly (Stretch & { forgotten: boolean })[];
  schedule: Schedule;
  now: Date;
}): DayHours[] {
  const { days, entries, schedule, now } = input;
  const byDay = new Map<string, { from: number; to: number }[]>();
  for (const entry of entries) {
    if (!entry.clockOut && entry.forgotten) continue;
    const day = attendanceDay(entry.clockIn, schedule);
    const from = Math.floor(entry.clockIn.getTime() / 1000);
    const to = Math.floor((entry.clockOut ?? now).getTime() / 1000);
    byDay.set(day, [...(byDay.get(day) ?? []), { from, to }]);
  }
  return days.map((day) => {
    const stretches = (byDay.get(day) ?? []).sort((a, b) => a.from - b.from);
    const breakSeconds = breakTakenOff(stretches, schedule.shift);
    const seconds =
      stretches.reduce((sum, { from, to }) => sum + Math.max(0, to - from), 0) -
      breakSeconds;
    const planned = plannedSeconds(day, schedule);
    return {
      day,
      seconds,
      breakSeconds,
      plannedSeconds: planned,
      overtimeSeconds:
        schedule.overtimePer === "day" ? Math.max(0, seconds - planned) : 0,
      closed: schedule.closed.has(day),
      away: awayOn(day, schedule),
    };
  });
}

/**
 * Overtime of a week, as the People setting counts it: what each day went
 * past its plan (per day), or what the whole week went past its plan (per
 * week, the default), so a long day evens out a short one.
 */
export function weekOvertime(
  days: readonly DayHours[],
  schedule: Pick<Schedule, "overtimePer">,
): number {
  const sum = (of: (day: DayHours) => number) =>
    days.reduce((total, day) => total + of(day), 0);
  if (schedule.overtimePer === "day") return sum((day) => day.overtimeSeconds);
  return Math.max(
    0,
    sum((day) => day.seconds) - sum((day) => day.plannedSeconds),
  );
}

/** Open for longer than the workspace allows. */
export const isForgotten = (clockIn: Date, now: Date, hours: number) =>
  now.getTime() - clockIn.getTime() > hours * 3_600_000;

import { and, eq, gte, inArray, lte } from "drizzle-orm";
import type { Calendars, WorkCenterHours } from "../calendar/service";
import {
  addDays,
  type DayHours,
  hoursOn,
  joinWindows,
  openWindows,
  subtractWindows,
  type WorkWindow,
} from "../calendar/windows";
import {
  staffingAssignmentTable,
  workspaceUserTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";

// When people are at work, and at which work center. Absences are days and
// hours here, never a reason.

export type Assignment = typeof staffingAssignmentTable.$inferSelect;
export type Away = {
  userId: string;
  from: string;
  to: string;
  hours: number | null;
};

const HOUR_MS = 3_600_000;

/** The assignments of people who are still in the workspace. */
export async function loadAssignments(
  executor: Executor,
  input: {
    workspaceId: string;
    from: string;
    to: string;
    userIds?: readonly string[];
  },
): Promise<Assignment[]> {
  const table = staffingAssignmentTable;
  const rows = await executor
    .select({ row: table })
    .from(table)
    .innerJoin(
      workspaceUserTable,
      and(
        eq(workspaceUserTable.workspaceId, table.workspaceId),
        eq(workspaceUserTable.userId, table.userId),
      ),
    )
    .where(
      and(
        eq(table.workspaceId, input.workspaceId),
        gte(table.day, input.from),
        lte(table.day, input.to),
        input.userIds ? inArray(table.userId, [...input.userIds]) : undefined,
      ),
    )
    .orderBy(table.day, table.createdAt, table.id);
  return rows.map(({ row }) => row);
}

export const weekdayOf = (day: string) =>
  new Date(`${day}T00:00:00Z`).getUTCDay();

/** The first `hours` of a day's windows; more than there is makes it longer. */
export function firstHours(
  windows: readonly WorkWindow[],
  hours: number,
): WorkWindow[] {
  let left = hours * HOUR_MS;
  const taken: WorkWindow[] = [];
  for (const { start, end } of windows) {
    if (left <= 0) return taken;
    const length = Math.min(+end - +start, left);
    taken.push({ start, end: new Date(+start + length) });
    left -= length;
  }
  const last = taken.at(-1);
  if (last && left > 0) last.end = new Date(+last.end + left);
  return taken;
}

/** The same without its last `hours`. */
export function withoutLast(
  windows: readonly WorkWindow[],
  hours: number,
): WorkWindow[] {
  const all = windows.reduce((sum, { start, end }) => sum + (+end - +start), 0);
  return firstHours(windows, Math.max(0, all / HOUR_MS - hours));
}

const windowsOn = (
  hours: readonly DayHours[],
  day: string,
  timezone: string,
): WorkWindow[] =>
  joinWindows(hours.flatMap((one) => hoursOn(one, day, timezone)));

/**
 * The hours an assignment stands for: its shift's, else the work center's own
 * on that day. A work center with no hours that day counts the person's own
 * usual shift of that day (P5-10). Overtime may be on a day nobody works
 * otherwise.
 */
export function assignedWindows(
  assignment: Pick<Assignment, "day" | "shiftId" | "hours" | "overtime">,
  center: WorkCenterHours,
  calendars: Calendars,
  away: readonly Away[],
  /** The person's own shift, from their profile. */
  ownShiftId: string | null = null,
): WorkWindow[] {
  const { day, overtime } = assignment;
  if (!overtime && center.closed.has(day)) return [];
  const off = away.filter(({ from, to }) => from <= day && day <= to);
  if (off.some(({ hours }) => hours === null)) return [];
  const shift = calendars.shifts.find(({ id }) => id === assignment.shiftId);
  // Nobody stands at a lights-out machine around the clock.
  const usual = center.alwaysOn
    ? calendars.siteHours(center.siteId).hours
    : center.hours;
  const today = usual.filter(({ days }) => days.includes(weekdayOf(day)));
  const own = calendars.shifts.find(({ id }) => id === ownShiftId);
  const ownToday =
    own && (overtime || own.days.includes(weekdayOf(day))) ? [own] : [];
  const hours = shift
    ? [shift]
    : today.length > 0
      ? today
      : ownToday.length > 0
        ? ownToday
        : overtime
          ? usual.slice(0, 1)
          : [];
  let windows = windowsOn(hours, day, center.timezone);
  if (assignment.hours !== null) {
    windows = firstHours(windows, Number(assignment.hours));
  }
  const hoursOff = off.reduce((sum, one) => sum + (one.hours ?? 0), 0);
  return hoursOff > 0 ? withoutLast(windows, hoursOff) : windows;
}

/** When a person is at work: in their own shift, else in their site's hours. */
export function workingWindows(
  person: { siteId: string | null; shiftId: string | null },
  calendars: Calendars,
  away: readonly Away[],
  from: Date,
  to: Date,
): WorkWindow[] {
  const place = calendars.siteHours(person.siteId);
  const shift = calendars.shifts.find(({ id }) => id === person.shiftId);
  const hours = shift ? [shift] : place.hours;
  const windows = openWindows({ ...place, hours }, from, to);
  const first = addDays(from.toISOString().slice(0, 10), -2);
  const last = addDays(to.toISOString().slice(0, 10), 2);
  const gone = away.flatMap((one) => {
    const days: WorkWindow[] = [];
    let day = one.from > first ? one.from : first;
    for (; day <= one.to && day <= last; day = addDays(day, 1)) {
      const all = windowsOn(
        hours.filter(({ days: on }) => on.includes(weekdayOf(day))),
        day,
        place.timezone,
      );
      days.push(
        ...(one.hours === null
          ? all
          : subtractWindows(all, withoutLast(all, one.hours))),
      );
    }
    return days;
  });
  return gone.length > 0
    ? subtractWindows(windows, joinWindows(gone))
    : windows;
}

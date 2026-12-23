import { and, desc, eq, gte, isNull, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { attendanceEntryTable } from "../database/schema";
import { publishEvent } from "../events";
import type { Executor } from "../inventory/catalog";
import { assertPerson } from "../people/members";
import {
  isPeopleAppOn,
  publishPeopleChange,
  recordEvent,
} from "../people/platform";
import { loadPeopleSettings } from "../people/settings";
import { cleanNotes } from "../supplier/clean";
import { daysOfWeek, mondayOf } from "../time-week/week";
import { shiftDate } from "../utils/calendar-date";
import { type PostingContext, withSafePosting } from "../utils/posting";
import { localDateString, startOfLocalDayUtc } from "../utils/zoned-date";
import {
  attendanceDay,
  dayHours,
  isForgotten,
  type Schedule,
  weekOvertime,
} from "./day";
import { loadSchedules } from "./schedule";
import {
  ATTENDANCE_EVENTS,
  ATTENDANCE_OFF,
  ATTENDANCE_RECORD_TYPE,
  type AttendanceEvent,
  MAX_ATTENDANCE_NOTE,
  MAX_ENTRY_HOURS,
} from "./types";

// The clock. People clock themselves in and out, and only the server's clock
// counts: a phone or a tablet with a wrong one can't move anyone's hours.
// Pressing twice, or sending again after a lost answer, changes nothing. The
// one time a person types is when they forgot to clock out; that one is
// marked, kept in the history and looked at by somebody else.

type Entry = typeof attendanceEntryTable.$inferSelect;
type Caller = { workspaceId: string; userId: string };

const ATTENDANCE_LOCK = 1572;

/** One person's attendance changes one at a time. */
export const lockAttendance = (
  tx: PostingContext["tx"],
  workspaceId: string,
  userId: string,
) =>
  tx.execute(
    sql`select pg_advisory_xact_lock(${ATTENDANCE_LOCK}::integer, hashtext(${`${workspaceId}:${userId}`}))`,
  );

async function openEntry(executor: Executor, caller: Caller) {
  const [entry] = await executor
    .select()
    .from(attendanceEntryTable)
    .where(
      and(
        eq(attendanceEntryTable.workspaceId, caller.workspaceId),
        eq(attendanceEntryTable.userId, caller.userId),
        isNull(attendanceEntryTable.clockOut),
        isNull(attendanceEntryTable.voidedAt),
      ),
    )
    .limit(1);
  return entry ?? null;
}

/** After the commit: open screens refetch, webhooks and the audit log hear. */
export function announceAttendance(
  context: PostingContext,
  event: (typeof ATTENDANCE_EVENTS)[keyof typeof ATTENDANCE_EVENTS],
  entry: Entry,
  userId: string,
  change?: AttendanceEvent["change"],
) {
  const data: AttendanceEvent = {
    workspaceId: entry.workspaceId,
    entryId: entry.id,
    personId: entry.userId,
    clockIn: entry.clockIn.toISOString(),
    clockOut: entry.clockOut?.toISOString() ?? null,
    voided: entry.voidedAt !== null,
    userId,
    change,
  };
  context.afterCommit(() =>
    publishPeopleChange({
      workspaceId: entry.workspaceId,
      recordType: "attendance",
      recordId: entry.id,
    }),
  );
  context.afterCommit(() => publishEvent(event, data));
}

/** Closes an open entry at a time its owner names, because they forgot. */
async function closeForgotten(
  context: PostingContext,
  open: Entry,
  leftAt: Date | undefined,
  now: Date,
) {
  if (!leftAt) {
    throw new HTTPException(409, {
      message:
        "You never clocked out the last time. Say when you left, then go on.",
    });
  }
  if (leftAt <= open.clockIn || leftAt > now) {
    throw new HTTPException(400, {
      message: "That has to be after you clocked in, and not in the future",
    });
  }
  if (+leftAt - +open.clockIn > MAX_ENTRY_HOURS * 3_600_000) {
    throw new HTTPException(400, {
      message: `One entry is at most ${MAX_ENTRY_HOURS} hours long`,
    });
  }
  const [closed] = await context.tx
    .update(attendanceEntryTable)
    .set({
      clockOut: leftAt,
      editedBy: open.userId,
      editedAt: now,
      forgottenAt: open.forgottenAt ?? now,
      reviewedBy: null,
      reviewedAt: null,
    })
    .where(eq(attendanceEntryTable.id, open.id))
    .returning();
  if (!closed) return;
  await recordEvent(context.tx, {
    workspaceId: open.workspaceId,
    recordType: ATTENDANCE_RECORD_TYPE,
    recordId: open.id,
    action: "forgotten_closed",
    actorId: open.userId,
    changes: { clockOut: { from: null, to: leftAt } },
  });
  announceAttendance(
    context,
    ATTENDANCE_EVENTS.clockedOut,
    closed,
    open.userId,
  );
}

async function onTheClock<Result>(
  caller: Caller,
  scope: string,
  run: (context: PostingContext, limit: number) => Promise<Result>,
) {
  await assertPerson(db, caller.workspaceId, caller.userId);
  const { result } = await withSafePosting(
    {
      ...caller,
      scope,
      recordType: ATTENDANCE_RECORD_TYPE,
      recordId: caller.userId,
      lock: async (tx) => {
        await lockAttendance(tx, caller.workspaceId, caller.userId);
        return loadPeopleSettings(tx, caller.workspaceId);
      },
    },
    (settings, context) => {
      if (!settings.attendance) {
        throw new HTTPException(409, { message: ATTENDANCE_OFF });
      }
      return run(context, settings.forgotClockOutHours);
    },
  );
  return result;
}

type ClockInput = { note?: string; leftAt?: Date };

export async function clockIn(caller: Caller, input: ClockInput) {
  const note = cleanNotes(input.note, "note", MAX_ATTENDANCE_NOTE);
  await onTheClock(caller, "attendance.clock_in", async (context, limit) => {
    const now = new Date();
    const open = await openEntry(context.tx, caller);
    if (open) {
      if (!isForgotten(open.clockIn, now, limit)) return;
      await closeForgotten(context, open, input.leftAt, now);
    }
    const [entry] = await context.tx
      .insert(attendanceEntryTable)
      .values({ ...caller, clockIn: now, note })
      .returning();
    if (!entry) throw new HTTPException(500, { message: "Failed to clock in" });
    announceAttendance(
      context,
      ATTENDANCE_EVENTS.clockedIn,
      entry,
      caller.userId,
    );
  });
  return clockState(caller);
}

export async function clockOut(caller: Caller, input: ClockInput) {
  const note = cleanNotes(input.note, "note", MAX_ATTENDANCE_NOTE);
  await onTheClock(caller, "attendance.clock_out", async (context, limit) => {
    const now = new Date();
    const open = await openEntry(context.tx, caller);
    // Clocked out already: what was asked for is true.
    if (!open) return;
    if (isForgotten(open.clockIn, now, limit)) {
      return closeForgotten(context, open, input.leftAt, now);
    }
    await closeNow(context, open, now, note);
  });
  return clockState(caller);
}

async function closeNow(
  context: PostingContext,
  open: Entry,
  at: Date,
  note: string | null,
) {
  const [closed] = await context.tx
    .update(attendanceEntryTable)
    .set({ clockOut: at, ...(note ? { note } : {}) })
    .where(eq(attendanceEntryTable.id, open.id))
    .returning();
  if (closed) {
    announceAttendance(
      context,
      ATTENDANCE_EVENTS.clockedOut,
      closed,
      open.userId,
    );
  }
}

/**
 * "End shift" on the floor clocks the person out as well, at the moment they
 * pressed it. A clock-out they forgot earlier stays open until they say when
 * they left; the end of the shift is never refused for it.
 */
export async function clockOutAtShiftEnd(
  context: PostingContext,
  input: Caller & { at?: Date },
): Promise<void> {
  const settings = await loadPeopleSettings(context.tx, input.workspaceId);
  if (!settings.attendance || !(await isPeopleAppOn(input.workspaceId))) return;
  await lockAttendance(context.tx, input.workspaceId, input.userId);
  const open = await openEntry(context.tx, input);
  const at = input.at ?? new Date();
  if (!open || at < open.clockIn) return;
  if (isForgotten(open.clockIn, at, settings.forgotClockOutHours)) return;
  await closeNow(context, open, at, null);
}

/** Entries of these people that can count on one of the days. */
export function entriesAround(
  executor: Executor,
  input: {
    workspaceId: string;
    userId: string;
    from: string;
    timezone: string;
  },
) {
  return executor
    .select()
    .from(attendanceEntryTable)
    .where(
      and(
        eq(attendanceEntryTable.workspaceId, input.workspaceId),
        eq(attendanceEntryTable.userId, input.userId),
        isNull(attendanceEntryTable.voidedAt),
        // A shift before midnight counts on the day after, never earlier.
        gte(
          attendanceEntryTable.clockIn,
          startOfLocalDayUtc(shiftDate(input.from, -1), input.timezone),
        ),
      ),
    )
    .orderBy(desc(attendanceEntryTable.clockIn));
}

/** What the clock page shows: in or out, today and this week. */
export async function clockState(caller: Caller) {
  const now = new Date();
  const [settings, person] = await Promise.all([
    loadPeopleSettings(db, caller.workspaceId),
    assertPerson(db, caller.workspaceId, caller.userId),
  ]);
  const around = localDateString(now, "UTC");
  const schedules = await loadSchedules(db, {
    workspaceId: caller.workspaceId,
    userIds: [caller.userId],
    from: shiftDate(around, -8),
    to: shiftDate(around, 8),
  });
  const schedule = schedules.get(caller.userId) as Schedule;
  const today = attendanceDay(now, schedule);
  const days = daysOfWeek(mondayOf(today));
  const entries = await entriesAround(db, {
    ...caller,
    from: days[0] ?? today,
    timezone: schedule.timezone,
  });
  // A clock-out forgotten long ago is still the open one.
  const open = await openEntry(db, caller);
  const forgotten = (entry: Pick<Entry, "clockIn" | "clockOut">) =>
    !entry.clockOut &&
    isForgotten(entry.clockIn, now, settings.forgotClockOutHours);
  const week = dayHours({
    days,
    entries: entries.map((entry) => ({
      ...entry,
      forgotten: forgotten(entry),
    })),
    schedule,
    now,
  });
  const current = week.find(({ day }) => day === today);
  const sum = (key: "seconds" | "plannedSeconds") =>
    week.reduce((total, day) => total + day[key], 0);
  return {
    enabled: settings.attendance,
    serverNow: now,
    timeZone: schedule.timezone,
    person: { id: person.id, name: person.name, image: person.image },
    shift: schedule.shift && {
      name: schedule.shift.name,
      startTime: schedule.shift.startTime,
      endTime: schedule.shift.endTime,
      breakMinutes: schedule.shift.breakMinutes,
    },
    open: open && {
      id: open.id,
      clockIn: open.clockIn,
      forgotten: forgotten(open),
    },
    today: {
      day: today,
      seconds: current?.seconds ?? 0,
      breakSeconds: current?.breakSeconds ?? 0,
      plannedSeconds: current?.plannedSeconds ?? 0,
      entries: entries
        .filter((entry) => attendanceDay(entry.clockIn, schedule) === today)
        .map(({ id, clockIn: from, clockOut: to }) => ({
          id,
          clockIn: from,
          clockOut: to,
        }))
        .reverse(),
    },
    week: {
      seconds: sum("seconds"),
      plannedSeconds: sum("plannedSeconds"),
      overtimeSeconds: weekOvertime(week, schedule),
    },
  };
}

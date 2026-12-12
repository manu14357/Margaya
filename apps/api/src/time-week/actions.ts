import { and, eq, isNull, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { decidesHoursOf, type HoursReach } from "../attendance/reach";
import db from "../database";
import {
  projectTable,
  type TimeWeekStatus,
  taskTable,
  timeEntryTable,
  timeWeekTable,
} from "../database/schema";
import { publishEvent } from "../events";
import type { Executor } from "../inventory/catalog";
import { assertPerson } from "../people/members";
import { publishPeopleChange, recordEvent } from "../people/platform";
import { loadPeopleSettings } from "../people/settings";
import { lockOrdersOfTime } from "../production-floor/timers";
import { cleanNotes, requiredLine } from "../supplier/clean";
import { assertTaskUnlocked } from "../task-approval/guards";
import correctTimeEntry from "../time-entry/controllers/correct-time-entry";
import { assertNotCorrection } from "../time-entry/corrections";
import { type PostingContext, withSafePosting } from "../utils/posting";
import { getWorkspaceTimezone, workspaceToday } from "../utils/timezone";
import { lockWeeks } from "./guard";
import {
  MAX_REASON,
  MAX_WEEK_NOTE,
  TIME_WEEK_EVENTS,
  TIME_WEEK_RECORD_TYPE,
  type TimeWeekEvent,
  type TimeWeekEventName,
  WEEK_NOT_FOUND,
} from "./types";
import { weekOf, weekRange } from "./week";

// A week is handed in by the person, and approved or sent back by their
// manager or whoever may approve weeks. From then on its hours stay: they
// change by a correction, or after the week is opened again. No row means
// the week was never handed in.

export type Week = typeof timeWeekTable.$inferSelect;
type Caller = { workspaceId: string; userId: string };

/** The person's own time of one week, in this workspace only. */
export async function timeOfWeek(
  executor: Executor,
  input: Caller & { weekStart: string; timezone: string },
) {
  const range = weekRange(input.weekStart, input.timezone);
  const [row] = await executor
    .select({
      // UTC without a zone: compared as the column keeps it.
      seconds: sql<number>`coalesce(sum(${timeEntryTable.duration}), 0)::float8`,
      running: sql<number>`(count(*) filter (where ${timeEntryTable.endTime} is null))::int`,
    })
    .from(timeEntryTable)
    .innerJoin(taskTable, eq(taskTable.id, timeEntryTable.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(
      and(
        eq(timeEntryTable.userId, input.userId),
        eq(projectTable.workspaceId, input.workspaceId),
        sql`${timeEntryTable.startTime} >= ${utc(range.from)}`,
        sql`${timeEntryTable.startTime} < ${utc(range.until)}`,
      ),
    );
  return { seconds: row?.seconds ?? 0, running: (row?.running ?? 0) > 0 };
}

/** An instant as time_entry keeps it: UTC, without a zone. */
export const utc = (at: Date) =>
  sql`(${at.toISOString()}::timestamptz at time zone 'UTC')`;

async function weekRow(
  executor: Executor,
  where: { workspaceId: string; userId: string; weekStart: string },
) {
  const [week] = await executor
    .select()
    .from(timeWeekTable)
    .where(
      and(
        eq(timeWeekTable.workspaceId, where.workspaceId),
        eq(timeWeekTable.userId, where.userId),
        eq(timeWeekTable.weekStart, where.weekStart),
      ),
    )
    .limit(1);
  return week;
}

async function remember(
  context: PostingContext,
  name: TimeWeekEventName,
  week: Week,
  input: {
    actorId: string;
    changes: Record<string, unknown>;
    status?: TimeWeekStatus | null;
    timeEntryId?: string;
  },
) {
  await recordEvent(context.tx, {
    workspaceId: week.workspaceId,
    recordType: TIME_WEEK_RECORD_TYPE,
    recordId: historyId(week),
    action: name.slice(name.indexOf(".") + 1),
    actorId: input.actorId,
    changes: input.changes,
  });
  const event: TimeWeekEvent = {
    workspaceId: week.workspaceId,
    weekId: week.id,
    personId: week.userId,
    weekStart: week.weekStart,
    minutes: week.minutes,
    status: input.status === undefined ? week.status : input.status,
    userId: input.actorId,
    timeEntryId: input.timeEntryId,
  };
  context.afterCommit(() =>
    publishPeopleChange({
      workspaceId: week.workspaceId,
      recordType: "time_week",
      recordId: week.id,
    }),
  );
  context.afterCommit(() => publishEvent(name, event));
}

/** Kept per person and Monday, so taking a week back loses no history. */
export const historyId = (week: { userId: string; weekStart: string }) =>
  `${week.userId}:${week.weekStart}`;

const minutesOf = (seconds: number) => Math.max(0, Math.round(seconds / 60));

/** Hands a week in. Again after it was sent back or taken back. */
export async function submitWeek(
  caller: Caller,
  input: { weekStart: string; note?: string | null },
): Promise<string> {
  const { weekStart } = input;
  const note = cleanNotes(input.note, "note", MAX_WEEK_NOTE);
  await assertPerson(db, caller.workspaceId, caller.userId);
  const { result } = await withSafePosting(
    {
      ...caller,
      scope: "time_week.submit",
      recordType: TIME_WEEK_RECORD_TYPE,
      recordId: historyId({ ...caller, weekStart }),
      lock: async (tx) => {
        await lockWeeks(tx, caller.workspaceId, caller.userId);
        return loadPeopleSettings(tx, caller.workspaceId);
      },
    },
    async (settings, context) => {
      const { tx } = context;
      if (!settings.weekSignOff) {
        throw new HTTPException(409, {
          message: "Weeks aren't signed off in this workspace",
        });
      }
      if (weekStart > (await workspaceToday(caller.workspaceId, tx))) {
        throw new HTTPException(409, {
          message: "This week hasn't started yet",
        });
      }
      const before = await weekRow(tx, { ...caller, weekStart });
      if (before && before.status !== "returned") {
        throw new HTTPException(409, {
          message:
            before.status === "approved"
              ? "This week is approved already"
              : "This week is handed in already",
        });
      }
      const time = await timeOfWeek(tx, {
        ...caller,
        weekStart,
        timezone: await getWorkspaceTimezone(caller.workspaceId, tx),
      });
      if (time.running) {
        throw new HTTPException(409, {
          message: "A timer of this week is still running. Stop it first.",
        });
      }
      const values = {
        status: "submitted" as const,
        minutes: minutesOf(time.seconds),
        note,
        submittedAt: new Date(),
        decidedBy: null,
        decidedAt: null,
        reason: null,
      };
      const [week] = before
        ? await tx
            .update(timeWeekTable)
            .set(values)
            .where(eq(timeWeekTable.id, before.id))
            .returning()
        : await tx
            .insert(timeWeekTable)
            .values({ ...caller, weekStart, ...values })
            .returning();
      if (!week) throw new HTTPException(500, { message: "Failed to save" });
      await remember(context, TIME_WEEK_EVENTS.submitted, week, {
        actorId: caller.userId,
        changes: {
          minutes: { from: before?.minutes ?? null, to: week.minutes },
        },
      });
      return week.id;
    },
  );
  return result;
}

/** Locks the week's person, then the week, and hands it to `run`. */
async function withWeek<Result>(
  who: HoursReach,
  weekId: string,
  scope: string,
  mayUse: (week: Week) => boolean,
  run: (week: Week, context: PostingContext) => Promise<Result>,
): Promise<Result> {
  const load = async (executor: Executor) => {
    const [week] = await executor
      .select()
      .from(timeWeekTable)
      .where(
        and(
          eq(timeWeekTable.id, weekId),
          eq(timeWeekTable.workspaceId, who.workspaceId),
        ),
      )
      .limit(1);
    if (!week) return undefined;
    const visible =
      who.seesAll || week.userId === who.userId || who.team.has(week.userId);
    return visible ? week : undefined;
  };
  const { result } = await withSafePosting(
    {
      workspaceId: who.workspaceId,
      userId: who.userId,
      scope,
      recordType: TIME_WEEK_RECORD_TYPE,
      recordId: weekId,
      notFoundMessage: WEEK_NOT_FOUND,
      lock: async (tx) => {
        const week = await load(tx);
        if (!week) return undefined;
        await lockWeeks(tx, week.workspaceId, week.userId);
        return load(tx);
      },
    },
    async (week, context) => {
      if (!mayUse(week)) {
        throw new HTTPException(403, {
          message:
            week.userId === who.userId
              ? "Somebody else has to approve your own hours"
              : "Only their manager or somebody who approves weeks can do this",
        });
      }
      return run(week, context);
    },
  );
  return result;
}

const wrong = (status: TimeWeekStatus) =>
  new HTTPException(409, {
    message: {
      submitted: "This week is waiting for approval",
      approved: "This week is approved already",
      returned: "This week isn't handed in",
    }[status],
  });

/** The person takes their week back, as long as nobody decided on it. */
export function withdrawWeek(who: HoursReach, weekId: string) {
  return withWeek(
    who,
    weekId,
    "time_week.withdraw",
    (week) => week.userId === who.userId,
    async (week, context) => {
      if (week.status !== "submitted") throw wrong(week.status);
      await context.tx
        .delete(timeWeekTable)
        .where(eq(timeWeekTable.id, week.id));
      await remember(context, TIME_WEEK_EVENTS.withdrawn, week, {
        actorId: who.userId,
        changes: {},
        status: null,
      });
    },
  );
}

export function approveWeek(who: HoursReach, weekId: string) {
  return withWeek(
    who,
    weekId,
    "time_week.approve",
    (week) => decidesHoursOf(who, week.userId),
    async (week, context) => {
      if (week.status !== "submitted") throw wrong(week.status);
      const [approved] = await context.tx
        .update(timeWeekTable)
        .set({
          status: "approved",
          decidedBy: who.userId,
          decidedAt: new Date(),
          reason: null,
        })
        .where(eq(timeWeekTable.id, week.id))
        .returning();
      if (!approved) return;
      await remember(context, TIME_WEEK_EVENTS.approved, approved, {
        actorId: who.userId,
        changes: { minutes: { from: null, to: approved.minutes } },
      });
    },
  );
}

/**
 * Gives a week back to its person, with a reason: one that waits is sent
 * back, one that was approved is opened again. Its hours can change then.
 */
export function returnWeek(
  who: HoursReach,
  weekId: string,
  from: "submitted" | "approved",
  rawReason: string,
) {
  const reason = requiredLine(rawReason, "reason", MAX_REASON);
  return withWeek(
    who,
    weekId,
    from === "approved" ? "time_week.reopen" : "time_week.return",
    (week) => decidesHoursOf(who, week.userId),
    async (week, context) => {
      if (week.status !== from) throw wrong(week.status);
      const [returned] = await context.tx
        .update(timeWeekTable)
        .set({
          status: "returned",
          decidedBy: who.userId,
          decidedAt: new Date(),
          reason,
        })
        .where(eq(timeWeekTable.id, week.id))
        .returning();
      if (!returned) return;
      await remember(
        context,
        from === "approved"
          ? TIME_WEEK_EVENTS.reopened
          : TIME_WEEK_EVENTS.returned,
        returned,
        { actorId: who.userId, changes: { reason } },
      );
    },
  );
}

/** Approves many at once; each one that can't be says why. */
export async function approveWeeks(
  who: HoursReach,
  weekIds: readonly string[],
) {
  const results: {
    weekId: string;
    approved: boolean;
    message: string | null;
  }[] = [];
  for (const weekId of [...new Set(weekIds)]) {
    try {
      await approveWeek(who, weekId);
      results.push({ weekId, approved: true, message: null });
    } catch (error) {
      if (!(error instanceof HTTPException) || error.status >= 500) throw error;
      results.push({ weekId, approved: false, message: error.message });
    }
  }
  return { results };
}

const ENTRY_NOT_FOUND = "Time entry not found";

/**
 * Corrects one entry of an approved week to `seconds`. The entry stays; a
 * second one holds the difference, and the reason stays in the week's
 * history. The week's total and the costs follow.
 */
export async function correctEntry(
  who: HoursReach,
  timeEntryId: string,
  input: {
    seconds: number;
    reason: string;
    hiddenProjectIds: readonly string[];
  },
): Promise<string> {
  const reason = requiredLine(input.reason, "reason", MAX_REASON);
  const load = async (executor: Executor) => {
    const [row] = await executor
      .select({ entry: timeEntryTable, projectId: projectTable.id })
      .from(timeEntryTable)
      .innerJoin(taskTable, eq(taskTable.id, timeEntryTable.taskId))
      .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
      .where(
        and(
          eq(timeEntryTable.id, timeEntryId),
          eq(projectTable.workspaceId, who.workspaceId),
          isNull(projectTable.deletedAt),
        ),
      )
      .limit(1);
    // Machine time is no one's; a project out of sight keeps its entries.
    if (!row?.entry.userId || input.hiddenProjectIds.includes(row.projectId)) {
      return undefined;
    }
    const personId = row.entry.userId;
    const visible =
      who.seesAll || personId === who.userId || who.team.has(personId);
    return visible ? { ...row.entry, userId: personId } : undefined;
  };
  const { result } = await withSafePosting(
    {
      workspaceId: who.workspaceId,
      userId: who.userId,
      scope: "time_week.correct",
      recordType: TIME_WEEK_RECORD_TYPE,
      recordId: timeEntryId,
      notFoundMessage: ENTRY_NOT_FOUND,
      lock: async (tx) => {
        const entry = await load(tx);
        if (!entry) return undefined;
        await lockOrdersOfTime(tx, eq(timeEntryTable.id, timeEntryId));
        await lockWeeks(tx, who.workspaceId, entry.userId);
        return load(tx);
      },
    },
    async (entry, context) => {
      const { tx } = context;
      if (!decidesHoursOf(who, entry.userId)) {
        throw new HTTPException(403, {
          message:
            entry.userId === who.userId
              ? "Somebody else has to correct your own approved hours"
              : "Only their manager or somebody who approves weeks can do this",
        });
      }
      assertNotCorrection(entry);
      await assertTaskUnlocked(entry.taskId);
      const timezone = await getWorkspaceTimezone(who.workspaceId, tx);
      const week = await weekRow(tx, {
        workspaceId: who.workspaceId,
        userId: entry.userId,
        weekStart: weekOf(entry.startTime, timezone),
      });
      if (week?.status !== "approved" || !entry.endTime) {
        throw new HTTPException(409, {
          message: "This week isn't approved. Change the entry itself.",
        });
      }
      const { from } = await correctTimeEntry(context, {
        entry,
        seconds: input.seconds,
        userId: who.userId,
      });
      const time = await timeOfWeek(tx, {
        workspaceId: who.workspaceId,
        userId: entry.userId,
        weekStart: week.weekStart,
        timezone,
      });
      const [updated] = await tx
        .update(timeWeekTable)
        .set({ minutes: minutesOf(time.seconds) })
        .where(eq(timeWeekTable.id, week.id))
        .returning();
      await remember(context, TIME_WEEK_EVENTS.corrected, updated ?? week, {
        actorId: who.userId,
        changes: { seconds: { from, to: input.seconds }, reason },
        timeEntryId,
      });
      return week.id;
    },
  );
  return result;
}

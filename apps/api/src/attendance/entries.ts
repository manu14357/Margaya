import { and, eq, gt, isNull, lt, ne, or, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { attendanceEntryTable } from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { assertPerson } from "../people/members";
import { publishPeopleChange, recordEvent } from "../people/platform";
import { diffFields } from "../record-event";
import { cleanNotes, requiredLine } from "../supplier/clean";
import { weekIsSigned } from "../time-week/guard";
import { type PostingContext, withSafePosting } from "../utils/posting";
import { announceAttendance, lockAttendance } from "./clock";
import { decidesHoursOf, type HoursReach, seesHoursOf } from "./reach";
import {
  ATTENDANCE_EVENTS,
  ATTENDANCE_NOT_FOUND,
  ATTENDANCE_RECORD_TYPE,
  MAX_ATTENDANCE_NOTE,
  MAX_ENTRY_HOURS,
} from "./types";

// Corrections. A time somebody wrote keeps the old one and a reason in the
// entry's history. People correct their own hours while the week is still
// theirs; somebody else then looks at it. An entry is never deleted: it is
// taken out of the hours, with a reason, and can be put back.

type Entry = typeof attendanceEntryTable.$inferSelect;
const MAX_REASON = 500;
const MIN_YEAR = 2000;

/** SQL: written by the person themselves, or forgotten, and not looked at. */
export const needsReviewSql = sql<boolean>`(${attendanceEntryTable.voidedAt} is null and ${attendanceEntryTable.reviewedAt} is null and ${attendanceEntryTable.clockOut} is not null and (${attendanceEntryTable.editedBy} = ${attendanceEntryTable.userId} or ${attendanceEntryTable.forgottenAt} is not null))`;

export const needsReview = (entry: Entry) =>
  !entry.voidedAt &&
  !entry.reviewedAt &&
  entry.clockOut !== null &&
  (entry.editedBy === entry.userId || entry.forgottenAt !== null);

/**
 * Whether the reader may change an entry: their own while the week isn't
 * signed, and those of the people whose hours they sign off.
 */
async function assertMayChange(
  executor: Executor,
  who: HoursReach,
  personId: string,
  at: readonly Date[],
) {
  if (decidesHoursOf(who, personId)) return;
  if (personId !== who.userId) {
    throw new HTTPException(403, {
      message: "Only their manager can change someone else's hours",
    });
  }
  if (await weekIsSigned(executor, { ...who, at })) {
    throw new HTTPException(409, {
      message:
        "This week is handed in or approved. Ask whoever approves it to change your hours.",
    });
  }
}

function assertTimes(clockIn: Date, clockOut: Date | null, now: Date) {
  if (clockIn > now || (clockOut && clockOut > now)) {
    throw new HTTPException(400, { message: "Times can't be in the future" });
  }
  // A year typed with two digits would hide the hours where nobody looks.
  if (clockIn.getUTCFullYear() < MIN_YEAR) {
    throw new HTTPException(400, { message: "Check the year of these times" });
  }
  if (!clockOut) return;
  if (clockOut <= clockIn) {
    throw new HTTPException(400, {
      message: "The clock-out has to be after the clock-in",
    });
  }
  if (+clockOut - +clockIn > MAX_ENTRY_HOURS * 3_600_000) {
    throw new HTTPException(400, {
      message: `One entry is at most ${MAX_ENTRY_HOURS} hours long`,
    });
  }
}

/** 409 when the person was clocked in already during these times. */
async function assertNoOverlap(
  executor: Executor,
  input: {
    workspaceId: string;
    userId: string;
    clockIn: Date;
    clockOut: Date | null;
    except?: string;
  },
) {
  const [other] = await executor
    .select({ id: attendanceEntryTable.id })
    .from(attendanceEntryTable)
    .where(
      and(
        eq(attendanceEntryTable.workspaceId, input.workspaceId),
        eq(attendanceEntryTable.userId, input.userId),
        isNull(attendanceEntryTable.voidedAt),
        input.except ? ne(attendanceEntryTable.id, input.except) : undefined,
        input.clockOut
          ? lt(attendanceEntryTable.clockIn, input.clockOut)
          : undefined,
        or(
          isNull(attendanceEntryTable.clockOut),
          gt(attendanceEntryTable.clockOut, input.clockIn),
        ),
      ),
    )
    .limit(1);
  if (other) {
    throw new HTTPException(409, {
      message: "These times overlap another entry of the same person",
    });
  }
}

/** Locks the person, then the entry, and hands it to `run`. */
async function withEntry(
  who: HoursReach,
  entryId: string,
  scope: string,
  run: (entry: Entry, context: PostingContext) => Promise<Entry | undefined>,
): Promise<string> {
  const load = async (executor: Executor) => {
    const [entry] = await executor
      .select()
      .from(attendanceEntryTable)
      .where(
        and(
          eq(attendanceEntryTable.id, entryId),
          eq(attendanceEntryTable.workspaceId, who.workspaceId),
        ),
      )
      .limit(1);
    // Hours the reader may not see aren't there for them.
    return entry && seesHoursOf(who, entry.userId) ? entry : undefined;
  };
  await withSafePosting(
    {
      workspaceId: who.workspaceId,
      userId: who.userId,
      scope,
      recordType: ATTENDANCE_RECORD_TYPE,
      recordId: entryId,
      notFoundMessage: ATTENDANCE_NOT_FOUND,
      lock: async (tx) => {
        const entry = await load(tx);
        if (!entry) return undefined;
        await lockAttendance(tx, entry.workspaceId, entry.userId);
        return load(tx);
      },
    },
    run,
  );
  return entryId;
}

/** Who writes about others has looked at it; about yourself, someone else. */
const written = (who: HoursReach, personId: string, now: Date) => {
  const own = personId === who.userId && !who.ownToo;
  return {
    editedBy: who.userId,
    editedAt: now,
    reviewedBy: own ? null : who.userId,
    reviewedAt: own ? null : now,
  };
};

export async function addAttendance(
  who: HoursReach,
  input: {
    userId: string;
    clockIn: Date;
    clockOut: Date;
    note?: string | null;
    reason: string;
  },
): Promise<string> {
  const reason = requiredLine(input.reason, "reason", MAX_REASON);
  const note = cleanNotes(input.note, "note", MAX_ATTENDANCE_NOTE);
  const now = new Date();
  assertTimes(input.clockIn, input.clockOut, now);
  await assertPerson(db, who.workspaceId, input.userId);
  const { result } = await withSafePosting(
    {
      workspaceId: who.workspaceId,
      userId: who.userId,
      scope: "attendance.add",
      recordType: ATTENDANCE_RECORD_TYPE,
      recordId: input.userId,
      lock: async (tx) => {
        await lockAttendance(tx, who.workspaceId, input.userId);
        return true;
      },
    },
    async (_row, context) => {
      const { tx } = context;
      await assertMayChange(tx, who, input.userId, [input.clockIn]);
      await assertNoOverlap(tx, { ...input, workspaceId: who.workspaceId });
      const [entry] = await tx
        .insert(attendanceEntryTable)
        .values({
          workspaceId: who.workspaceId,
          userId: input.userId,
          clockIn: input.clockIn,
          clockOut: input.clockOut,
          note,
          ...written(who, input.userId, now),
        })
        .returning();
      if (!entry) throw new HTTPException(500, { message: "Failed to save" });
      await recordEvent(tx, {
        workspaceId: who.workspaceId,
        recordType: ATTENDANCE_RECORD_TYPE,
        recordId: entry.id,
        action: "added",
        actorId: who.userId,
        changes: {
          clockIn: { from: null, to: entry.clockIn },
          clockOut: { from: null, to: entry.clockOut },
          reason,
        },
      });
      announceAttendance(
        context,
        ATTENDANCE_EVENTS.corrected,
        entry,
        who.userId,
        "added",
      );
      return entry.id;
    },
  );
  return result;
}

export function correctAttendance(
  who: HoursReach,
  entryId: string,
  input: {
    clockIn?: Date;
    clockOut?: Date;
    note?: string | null;
    reason: string;
  },
): Promise<string> {
  const reason = requiredLine(input.reason, "reason", MAX_REASON);
  return withEntry(
    who,
    entryId,
    "attendance.correct",
    async (entry, context) => {
      const { tx } = context;
      const now = new Date();
      if (entry.voidedAt) {
        throw new HTTPException(409, {
          message: "This entry was taken out of the hours. Put it back first.",
        });
      }
      const next = {
        clockIn: input.clockIn ?? entry.clockIn,
        clockOut: input.clockOut ?? entry.clockOut,
        note:
          input.note === undefined
            ? entry.note
            : cleanNotes(input.note, "note", MAX_ATTENDANCE_NOTE),
      };
      const changes = diffFields(entry, next, ["clockIn", "clockOut", "note"]);
      if (Object.keys(changes).length === 0) {
        throw new HTTPException(400, { message: "Nothing would change" });
      }
      await assertMayChange(tx, who, entry.userId, [
        entry.clockIn,
        next.clockIn,
      ]);
      assertTimes(next.clockIn, next.clockOut, now);
      await assertNoOverlap(tx, {
        ...next,
        workspaceId: entry.workspaceId,
        userId: entry.userId,
        except: entry.id,
      });
      const [updated] = await tx
        .update(attendanceEntryTable)
        .set({ ...next, ...written(who, entry.userId, now) })
        .where(eq(attendanceEntryTable.id, entry.id))
        .returning();
      if (!updated) return;
      await recordEvent(tx, {
        workspaceId: entry.workspaceId,
        recordType: ATTENDANCE_RECORD_TYPE,
        recordId: entry.id,
        action: "corrected",
        actorId: who.userId,
        changes: { ...changes, reason },
      });
      announceAttendance(
        context,
        ATTENDANCE_EVENTS.corrected,
        updated,
        who.userId,
        "changed",
      );
      return updated;
    },
  );
}

/** Takes an entry out of the hours, or puts it back. */
export function setAttendanceVoided(
  who: HoursReach,
  entryId: string,
  voided: boolean,
  rawReason: string,
): Promise<string> {
  const reason = requiredLine(rawReason, "reason", MAX_REASON);
  return withEntry(
    who,
    entryId,
    voided ? "attendance.void" : "attendance.restore",
    async (entry, context) => {
      const { tx } = context;
      if (!decidesHoursOf(who, entry.userId)) {
        throw new HTTPException(403, {
          message: "Only whoever signs off these hours can take them out",
        });
      }
      if ((entry.voidedAt !== null) === voided) {
        throw new HTTPException(409, {
          message: voided
            ? "This entry is out of the hours already"
            : "This entry counts already",
        });
      }
      if (!voided) {
        await assertNoOverlap(tx, { ...entry, except: entry.id });
      }
      const now = new Date();
      const [updated] = await tx
        .update(attendanceEntryTable)
        .set({
          voidedAt: voided ? now : null,
          ...written(who, entry.userId, now),
        })
        .where(eq(attendanceEntryTable.id, entry.id))
        .returning();
      if (!updated) return;
      await recordEvent(tx, {
        workspaceId: entry.workspaceId,
        recordType: ATTENDANCE_RECORD_TYPE,
        recordId: entry.id,
        action: voided ? "voided" : "restored",
        actorId: who.userId,
        changes: { reason },
      });
      announceAttendance(
        context,
        ATTENDANCE_EVENTS.corrected,
        updated,
        who.userId,
        voided ? "voided" : "restored",
      );
      return updated;
    },
  );
}

/**
 * Marks entries as looked at. Those that aren't there, aren't the reader's
 * to review or need no review are left out of the answer.
 */
export async function reviewAttendance(
  who: HoursReach,
  entryIds: readonly string[],
): Promise<{ reviewed: string[] }> {
  const reviewed: string[] = [];
  for (const entryId of [...new Set(entryIds)]) {
    try {
      await withEntry(
        who,
        entryId,
        "attendance.review",
        async (entry, context) => {
          if (!needsReview(entry) || !decidesHoursOf(who, entry.userId)) return;
          const [updated] = await context.tx
            .update(attendanceEntryTable)
            .set({ reviewedBy: who.userId, reviewedAt: new Date() })
            .where(eq(attendanceEntryTable.id, entry.id))
            .returning();
          if (!updated) return;
          await recordEvent(context.tx, {
            workspaceId: entry.workspaceId,
            recordType: ATTENDANCE_RECORD_TYPE,
            recordId: entry.id,
            action: "reviewed",
            actorId: who.userId,
          });
          context.afterCommit(() => reviewed.push(entry.id));
          context.afterCommit(() =>
            publishPeopleChange({
              workspaceId: entry.workspaceId,
              recordType: "attendance",
              recordId: entry.id,
            }),
          );
          return updated;
        },
      );
    } catch (error) {
      if (!(error instanceof HTTPException)) throw error;
    }
  }
  return { reviewed };
}

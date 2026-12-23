import { and, eq, isNull, sql } from "drizzle-orm";
import db from "../database";
import {
  attendanceEntryTable,
  peopleSettingsTable,
  userTable,
  workspaceUserTable,
} from "../database/schema";
import { notifySystem } from "../notification/system";
import { publishPeopleChange } from "../people/platform";
import { managerOf } from "../people/service";
import { HOURLY_JOB_HOLD_MS, withJobLease } from "../scheduler/leader-lock";
import { workspaceAppEnabledCondition } from "../workspace-app/gate";

// Forgotten clock-outs. Every hour, on one instance at a time: an entry open
// for longer than the workspace allows is marked once, and the person and
// their manager get a notice. When they left is never guessed; the entry
// stays open until somebody says it.

export const FORGOTTEN_LEASE = "attendance-forgotten";
export const FORGOTTEN_NOTICE_TYPE = "attendance_forgotten";
const LEASE_MS = 10 * 60 * 1000;
const BATCH = 1_000;

export async function markForgotten(now: Date) {
  const due = db
    .select({ id: attendanceEntryTable.id })
    .from(attendanceEntryTable)
    .innerJoin(
      peopleSettingsTable,
      eq(peopleSettingsTable.workspaceId, attendanceEntryTable.workspaceId),
    )
    .where(
      and(
        isNull(attendanceEntryTable.clockOut),
        isNull(attendanceEntryTable.voidedAt),
        isNull(attendanceEntryTable.forgottenAt),
        eq(peopleSettingsTable.attendance, true),
        sql`${attendanceEntryTable.clockIn} < ${now.toISOString()}::timestamptz - ${peopleSettingsTable.forgotClockOutHours} * interval '1 hour'`,
        workspaceAppEnabledCondition(
          "people",
          sql`${attendanceEntryTable.workspaceId}`,
        ),
      ),
    )
    .limit(BATCH);
  const marked = await db
    .update(attendanceEntryTable)
    .set({ forgottenAt: now })
    .where(
      and(
        sql`${attendanceEntryTable.id} in ${due}`,
        isNull(attendanceEntryTable.clockOut),
      ),
    )
    .returning();
  let degraded = false;
  for (const entry of marked) {
    try {
      await tell(entry);
    } catch (error) {
      degraded = true;
      console.error("attendance: failed to tell about a clock-out", error);
    }
  }
  return { degraded, marked: marked.length };
}

async function tell(entry: typeof attendanceEntryTable.$inferSelect) {
  const { workspaceId, userId } = entry;
  await publishPeopleChange({
    workspaceId,
    recordType: "attendance",
    recordId: entry.id,
  });
  const [person] = await db
    .select({ name: userTable.name })
    .from(workspaceUserTable)
    .innerJoin(userTable, eq(userTable.id, workspaceUserTable.userId))
    .where(
      and(
        eq(workspaceUserTable.workspaceId, workspaceId),
        eq(workspaceUserTable.userId, userId),
      ),
    )
    .limit(1);
  // Somebody who left the workspace is told nothing.
  if (!person) return;
  const managerId = await managerOf(db, workspaceId, userId);
  for (const reader of [userId, managerId]) {
    if (!reader) continue;
    const own = reader === userId;
    await notifySystem({
      userId: reader,
      type: FORGOTTEN_NOTICE_TYPE,
      // English fallbacks for email and digests; the web renders the type.
      title: own
        ? "Did you forget to clock out?"
        : `${person.name} may have forgotten to clock out`,
      content: own
        ? "You are still clocked in. Say when you left."
        : "Their hours stay open until somebody says when they left.",
      eventData: {
        workspaceId,
        attendanceId: entry.id,
        personId: userId,
        personName: person.name,
        own,
        clockIn: entry.clockIn.toISOString(),
      },
      resourceId: workspaceId,
      resourceType: "workspace",
      actorId: null,
    });
  }
}

/** The scheduler entry: one bounded pass on one instance at a time. */
export function runForgottenClockOuts(now: Date = new Date()) {
  return withJobLease(
    FORGOTTEN_LEASE,
    () => markForgotten(now),
    () => ({ degraded: false, marked: 0 }),
    { leaseMs: LEASE_MS, holdMs: HOURLY_JOB_HOLD_MS },
  );
}

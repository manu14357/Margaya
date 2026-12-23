import { and, eq, inArray } from "drizzle-orm";
import db from "../database";
import {
  trainingAssignmentTable,
  trainingCompletionTable,
  trainingCourseTable,
  trainingNoticeTable,
  workspaceAppTable,
} from "../database/schema";
import { hourIn } from "../lot/expiry-notices";
import { notifySystem } from "../notification/system";
import { HOURLY_JOB_HOLD_MS, withJobLease } from "../scheduler/leader-lock";
import { getWorkspaceTimezone, todayInTimezone } from "../utils/timezone";
import { type AssignmentRow, rostersOf } from "./assignments";
import { addDays } from "./grading";
import { DUE_SOON_DAYS, TRAINING_APP_KEY } from "./types";

// Training notices: "assigned to you", "due soon" and "overdue", each once
// per person and assignment (training_notice). People who join a target
// later get theirs on the next pass. The job looks every hour on one
// instance; a new assignment is told about at once. Never a score.

export const TRAINING_NOTICE_LEASE = "training-notices";
const LEASE_MS = 10 * 60 * 1000;
const FROM_HOUR = 6;
const MAX_ASSIGNMENTS = 2_000;

export type TrainingNoticeKind = "assigned" | "due_soon" | "overdue";
export const TRAINING_NOTICE_TYPES: Record<TrainingNoticeKind, string> = {
  assigned: "training_assigned",
  due_soon: "training_due_soon",
  overdue: "training_overdue",
};

/** Pure: which notice a person is owed now, if any (one per pass). */
export function noticeDue(input: {
  dueOn: string | null;
  today: string;
  sent: ReadonlySet<TrainingNoticeKind>;
}): TrainingNoticeKind | null {
  if (!input.sent.has("assigned")) return "assigned";
  if (!input.dueOn) return null;
  if (input.dueOn < input.today)
    return input.sent.has("overdue") ? null : "overdue";
  if (input.dueOn <= addDays(input.today, DUE_SOON_DAYS)) {
    return input.sent.has("due_soon") ? null : "due_soon";
  }
  return null;
}

const ENGLISH: Record<TrainingNoticeKind, (title: string) => string> = {
  assigned: (title) => `You were asked to take "${title}"`,
  due_soon: (title) => `"${title}" is due soon`,
  overdue: (title) => `"${title}" is overdue`,
};

async function tellAssignments(
  workspaceId: string,
  assignments: readonly (AssignmentRow & { title: string })[],
  today: string,
) {
  if (assignments.length === 0) return 0;
  const ids = assignments.map((a) => a.id);
  const [rosters, completions, sent] = await Promise.all([
    rostersOf(db, workspaceId, assignments),
    db
      .select({
        assignmentId: trainingCompletionTable.assignmentId,
        userId: trainingCompletionTable.userId,
      })
      .from(trainingCompletionTable)
      .where(inArray(trainingCompletionTable.assignmentId, ids)),
    db
      .select({
        assignmentId: trainingNoticeTable.assignmentId,
        userId: trainingNoticeTable.userId,
        kind: trainingNoticeTable.kind,
      })
      .from(trainingNoticeTable)
      .where(inArray(trainingNoticeTable.assignmentId, ids)),
  ]);
  const done = new Set(completions.map((c) => `${c.assignmentId}:${c.userId}`));
  const sentTo = new Map<string, Set<TrainingNoticeKind>>();
  for (const row of sent) {
    const key = `${row.assignmentId}:${row.userId}`;
    sentTo.set(key, (sentTo.get(key) ?? new Set()).add(row.kind));
  }
  let told = 0;
  for (const assignment of assignments) {
    for (const person of rosters.get(assignment.id) ?? []) {
      const key = `${assignment.id}:${person.id}`;
      if (done.has(key)) continue;
      const kind = noticeDue({
        dueOn: assignment.dueOn,
        today,
        sent: sentTo.get(key) ?? new Set(),
      });
      if (!kind) continue;
      // The row is the claim: two passes never tell twice.
      const [claimed] = await db
        .insert(trainingNoticeTable)
        .values({
          workspaceId,
          assignmentId: assignment.id,
          userId: person.id,
          kind,
        })
        .onConflictDoNothing()
        .returning({ kind: trainingNoticeTable.kind });
      if (!claimed) continue;
      await notifySystem({
        userId: person.id,
        type: TRAINING_NOTICE_TYPES[kind],
        title: ENGLISH[kind](assignment.title),
        content: assignment.dueOn ? `Due ${assignment.dueOn}.` : "",
        eventData: {
          workspaceId,
          assignmentId: assignment.id,
          courseId: assignment.courseId,
          courseTitle: assignment.title,
          dueOn: assignment.dueOn,
        },
        resourceId: workspaceId,
        resourceType: "workspace",
        actorId: null,
      });
      told++;
    }
  }
  return told;
}

async function openAssignments(workspaceId: string, only?: readonly string[]) {
  const rows = await db
    .select({
      assignment: trainingAssignmentTable,
      title: trainingCourseTable.title,
    })
    .from(trainingAssignmentTable)
    .innerJoin(
      trainingCourseTable,
      eq(trainingCourseTable.id, trainingAssignmentTable.courseId),
    )
    .where(
      and(
        eq(trainingAssignmentTable.workspaceId, workspaceId),
        eq(trainingCourseTable.status, "active"),
        only ? inArray(trainingAssignmentTable.id, [...only]) : undefined,
      ),
    )
    .limit(MAX_ASSIGNMENTS);
  return rows.map((row) => ({ ...row.assignment, title: row.title }));
}

/** Right after assigning: "assigned to you" without waiting for the job. */
export async function tellNewAssignments(
  workspaceId: string,
  assignmentIds: readonly string[],
) {
  if (assignmentIds.length === 0) return 0;
  const timezone = await getWorkspaceTimezone(workspaceId);
  return tellAssignments(
    workspaceId,
    await openAssignments(workspaceId, assignmentIds),
    todayInTimezone(timezone, new Date()),
  );
}

export async function tellAboutTraining(now: Date) {
  const outcome = { degraded: false, notified: 0 };
  const workspaces = await db
    .select({ id: workspaceAppTable.workspaceId })
    .from(workspaceAppTable)
    .where(
      and(
        eq(workspaceAppTable.appKey, TRAINING_APP_KEY),
        eq(workspaceAppTable.enabled, true),
      ),
    );
  for (const { id } of workspaces) {
    try {
      const timezone = await getWorkspaceTimezone(id);
      if (hourIn(timezone, now) < FROM_HOUR) continue;
      outcome.notified += await tellAssignments(
        id,
        await openAssignments(id),
        todayInTimezone(timezone, now),
      );
    } catch (error) {
      outcome.degraded = true;
      console.error("training: failed to send training notices", error);
    }
  }
  return outcome;
}

/** The scheduler entry: one bounded pass on one instance at a time. */
export function runTrainingNotices(now: Date = new Date()) {
  return withJobLease(
    TRAINING_NOTICE_LEASE,
    () => tellAboutTraining(now),
    () => ({ degraded: false, notified: 0 }),
    { leaseMs: LEASE_MS, holdMs: HOURLY_JOB_HOLD_MS },
  );
}

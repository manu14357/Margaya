import { and, desc, eq, inArray, ne, or } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { isClosedGroup, isCompletedGroup } from "../column/groups";
import db from "../database";
import {
  changeRequestTable,
  columnTable,
  taskApprovalRequestTable,
  taskTable,
} from "../database/schema";
import { assertTaskInstructionsFinished } from "../work-instruction/task-guard";
import { taskFingerprints } from "./fingerprint";
import { changedParts } from "./state";

// Lock-on-close and required approvals, enforced on every path that writes a
// task. Both are project settings stored on columns (`column.locks_tasks`,
// `column.requires_approval`) and do nothing until someone turns them on, so
// a project without them pays one indexed lookup per write.

export const LOCKED_TASK_MESSAGE =
  "This task is locked because it is closed. Someone allowed to reopen locked tasks must reopen it before it can change.";
export const LOCKED_TASKS_MESSAGE =
  "Some of these tasks are locked because they are closed. Reopen them before changing them.";

type ColumnLockFields = { locksTasks: boolean; group: string };

/** A column locks its tasks only while it is in a closed group. */
export function isLockingColumn(
  column: ColumnLockFields | null | undefined,
): boolean {
  return Boolean(column?.locksTasks && isClosedGroup(column.group));
}

type Reader = Pick<typeof db, "select">;

/** The ids among `taskIds` that sit in a locking column. */
export async function lockedTaskIds(
  taskIds: readonly string[],
  reader: Reader = db,
): Promise<Set<string>> {
  const ids = [...new Set(taskIds)];
  if (ids.length === 0) return new Set();
  const rows = await reader
    .select({ id: taskTable.id })
    .from(taskTable)
    .innerJoin(columnTable, eq(columnTable.id, taskTable.columnId))
    .where(
      and(
        inArray(taskTable.id, ids),
        eq(columnTable.locksTasks, true),
        inArray(columnTable.group, ["completed", "cancelled"]),
      ),
    );
  return new Set(rows.map((row) => row.id));
}

/** Refuses any change to a locked task (409). */
export async function assertTaskUnlocked(
  taskId: string,
  reader: Reader = db,
): Promise<void> {
  if ((await lockedTaskIds([taskId], reader)).size > 0) {
    throw new HTTPException(409, { message: LOCKED_TASK_MESSAGE });
  }
}

export const CHANGE_REQUEST_IN_REVIEW_MESSAGE =
  "This task is a change request in review. Its approval belongs to the change request: send it back to draft from the change request to withdraw or ask again.";

/** The task is a change request in review, which owns its approval round. */
export async function isChangeRequestInReview(
  taskId: string,
  reader: Reader = db,
): Promise<boolean> {
  const [row] = await reader
    .select({ stage: changeRequestTable.stage })
    .from(changeRequestTable)
    .where(eq(changeRequestTable.taskId, taskId))
    .limit(1);
  return row?.stage === "in_review";
}

/**
 * Refuses the generic request and withdraw routes on a change request's task
 * while it is in review (409): that round is the change request's own, opened
 * by its submit (and the approval policy), and only it may move the stage.
 */
export async function assertNotChangeRequestInReview(
  taskId: string,
  reader: Reader = db,
): Promise<void> {
  if (await isChangeRequestInReview(taskId, reader)) {
    throw new HTTPException(409, { message: CHANGE_REQUEST_IN_REVIEW_MESSAGE });
  }
}

/** Refuses a change to several tasks when any of them is locked (409). */
export async function assertTasksUnlocked(
  taskIds: readonly string[],
  reader: Reader = db,
): Promise<void> {
  const locked = await lockedTaskIds(taskIds, reader);
  if (locked.size === 0) return;
  throw new HTTPException(409, {
    message: taskIds.length === 1 ? LOCKED_TASK_MESSAGE : LOCKED_TASKS_MESSAGE,
  });
}

export type TargetColumn = {
  id: string;
  name: string;
  requiresApproval: boolean;
  /** The column's status group. */
  group: string;
} | null;

export type ApprovalGap = "missing" | "changed";

/**
 * Why each task may not enter a column that requires approval: its newest
 * request (cancelled ones aside) is not approved ("missing"), or the task
 * changed after it was approved ("changed"). Tasks absent from the map are
 * clear.
 */
export async function approvalGaps(
  taskIds: readonly string[],
): Promise<Map<string, ApprovalGap>> {
  const ids = [...new Set(taskIds)];
  const gaps = new Map<string, ApprovalGap>();
  if (ids.length === 0) return gaps;
  const requests = await db
    .selectDistinctOn([taskApprovalRequestTable.taskId], {
      taskId: taskApprovalRequestTable.taskId,
      status: taskApprovalRequestTable.status,
      approvedFingerprint: taskApprovalRequestTable.approvedFingerprint,
    })
    .from(taskApprovalRequestTable)
    .where(
      and(
        inArray(taskApprovalRequestTable.taskId, ids),
        ne(taskApprovalRequestTable.status, "cancelled"),
      ),
    )
    .orderBy(
      taskApprovalRequestTable.taskId,
      desc(taskApprovalRequestTable.createdAt),
      desc(taskApprovalRequestTable.id),
    );
  const newest = new Map(requests.map((row) => [row.taskId, row]));
  const approvedIds = requests
    .filter((row) => row.status === "approved")
    .map((row) => row.taskId);
  const current = await taskFingerprints(approvedIds);
  for (const id of ids) {
    const request = newest.get(id);
    if (request?.status !== "approved") {
      gaps.set(id, "missing");
      continue;
    }
    if (changedParts(request.approvedFingerprint, current.get(id)).length) {
      gaps.set(id, "changed");
    }
  }
  return gaps;
}

function approvalRequiredMessage(
  column: NonNullable<TargetColumn>,
  gap: ApprovalGap,
  many: boolean,
): string {
  if (gap === "changed") {
    return many
      ? `Some of these tasks changed after they were approved. Request approval again before moving them to "${column.name}".`
      : `This task changed after it was approved. Request approval again before moving it to "${column.name}".`;
  }
  return many
    ? `"${column.name}" requires an approved approval record. Some of these tasks are not approved yet.`
    : `"${column.name}" requires an approved approval record. Request approval on this task and wait until it is approved.`;
}

type MovingTask = { id: string; columnId: string | null };

/**
 * The checks for moving tasks into `target` (a status write): a locked task
 * may not leave its column (reopening is its own route), and a column that
 * requires approval takes only approved, unchanged tasks, and completing a
 * task needs its required work instruction finished. Tasks already in the
 * target column pass the approval check. `allowLockedExit` is for the
 * reopen route only.
 */
export async function assertStatusMoveAllowed(input: {
  tasks: readonly MovingTask[];
  target: TargetColumn;
  allowLockedExit?: boolean;
}): Promise<void> {
  const leaving = input.tasks.filter(
    (task) => task.columnId !== (input.target?.id ?? null),
  );
  if (leaving.length === 0) return;
  const many = input.tasks.length > 1;

  if (!input.allowLockedExit) {
    const locked = await lockedTaskIds(leaving.map((task) => task.id));
    if (locked.size > 0) {
      throw new HTTPException(409, {
        message: many ? LOCKED_TASKS_MESSAGE : LOCKED_TASK_MESSAGE,
      });
    }
  }

  const target = input.target;
  if (isCompletedGroup(target?.group)) {
    await assertTaskInstructionsFinished(leaving.map((task) => task.id));
  }
  if (!target?.requiresApproval) return;
  const gaps = await approvalGaps(leaving.map((task) => task.id));
  if (gaps.size === 0) return;
  const gap = [...gaps.values()].includes("missing") ? "missing" : "changed";
  throw new HTTPException(409, {
    message: approvalRequiredMessage(target, gap, many),
  });
}

/**
 * assertStatusWriteAllowed as a yes or no, for integrations and imports that
 * skip a refused move instead of failing.
 */
export async function statusWriteAllowed(
  taskIds: readonly string[],
  slug: string,
): Promise<boolean> {
  try {
    await assertStatusWriteAllowed(taskIds, slug);
    return true;
  } catch (error) {
    if (error instanceof HTTPException && error.status === 409) return false;
    throw error;
  }
}

/** The column a status write lands in, with what the checks need. */
export async function targetColumnBySlug(
  projectId: string,
  slug: string,
): Promise<TargetColumn> {
  const [column] = await db
    .select({
      id: columnTable.id,
      name: columnTable.name,
      requiresApproval: columnTable.requiresApproval,
      group: columnTable.group,
    })
    .from(columnTable)
    .where(
      and(eq(columnTable.projectId, projectId), eq(columnTable.slug, slug)),
    )
    .limit(1);
  return column ?? null;
}

/** A project's columns that don't take every task, by id. */
export async function gatedColumnsOf(
  projectId: string,
): Promise<Map<string, NonNullable<TargetColumn>>> {
  const rows = await db
    .select({
      id: columnTable.id,
      name: columnTable.name,
      requiresApproval: columnTable.requiresApproval,
      group: columnTable.group,
    })
    .from(columnTable)
    .where(
      and(
        eq(columnTable.projectId, projectId),
        or(
          eq(columnTable.requiresApproval, true),
          eq(columnTable.group, "completed"),
        ),
      ),
    );
  return new Map(rows.map((row) => [row.id, row]));
}

/**
 * The status-write check for tasks read by id: loads their current columns
 * and runs assertStatusMoveAllowed per project for the column `slug` names.
 */
export async function assertStatusWriteAllowed(
  taskIds: readonly string[],
  slug: string,
  options: { allowLockedExit?: boolean } = {},
): Promise<void> {
  const ids = [...new Set(taskIds)];
  if (ids.length === 0) return;
  const tasks = await db
    .select({
      id: taskTable.id,
      projectId: taskTable.projectId,
      columnId: taskTable.columnId,
    })
    .from(taskTable)
    .where(inArray(taskTable.id, ids));
  const projectIds = [...new Set(tasks.map((task) => task.projectId))];
  for (const projectId of projectIds) {
    await assertStatusMoveAllowed({
      tasks: tasks.filter((task) => task.projectId === projectId),
      target: await targetColumnBySlug(projectId, slug),
      allowLockedExit: options.allowLockedExit,
    });
  }
}

import { and, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { changeRequestTable, columnTable, taskTable } from "../database/schema";
import { publishEvent } from "../events";
import { jsonError } from "../item-method/errors";
import updateTaskStatus from "../task/controllers/update-task-status";
import { CHANGE_REQUEST_NOT_FOUND } from "./access";
import type { Transaction } from "./platform";
import { type ChangeRequestStage, STAGE_COLUMN_SLUGS } from "./types";

// Shared steps of every change request write: the row lock, the stage
// checks with stable codes, the events (ids and numbers only) and the
// best-effort move of the task to the column that matches the stage.

export const CHANGE_FROZEN_CODE = "CHANGE_FROZEN";
export const STAGE_CONFLICT_CODE = "STATUS_CONFLICT";
export const RELEASE_RUNNING_CODE = "RELEASE_RUNNING";

export type LockedChangeRequest = typeof changeRequestTable.$inferSelect;

/**
 * Locks the change request row (FOR UPDATE) first, as the method lock
 * expects: change request, then BOM structure, then item methods. With
 * `nowait`, a second writer gets 409 at once instead of waiting.
 */
export async function lockChangeRequest(
  tx: Transaction,
  id: string,
  options: { nowait?: boolean } = {},
): Promise<LockedChangeRequest> {
  try {
    const query = tx
      .select()
      .from(changeRequestTable)
      .where(eq(changeRequestTable.id, id));
    const [row] = options.nowait
      ? await query.for("update", { noWait: true })
      : await query.for("update");
    if (!row)
      throw new HTTPException(404, { message: CHANGE_REQUEST_NOT_FOUND });
    return row;
  } catch (error) {
    if (pgCode(error) === "55P03") {
      throw jsonError(409, {
        code: RELEASE_RUNNING_CODE,
        message:
          "This change request is being changed by someone else right now. Try again in a moment.",
      });
    }
    throw error;
  }
}

export function pgCode(error: unknown): string | undefined {
  return (
    (error as { code?: string })?.code ??
    (error as { cause?: { code?: string } })?.cause?.code
  );
}

/** Affected items and drafts change only in draft (409 CHANGE_FROZEN). */
export function assertDraftStage(stage: ChangeRequestStage) {
  if (stage === "draft") return;
  throw jsonError(409, {
    code: CHANGE_FROZEN_CODE,
    stage,
    message:
      stage === "released"
        ? "This change request is released; its items can't change."
        : stage === "cancelled"
          ? "This change request is cancelled. Reopen it to change its items."
          : "This change request is in review or approved, so its items are frozen. Send it back to draft to change them.",
  });
}

/** The caller saw another stage than the one stored (compare-and-swap). */
export function assertExpectedStage(
  stored: ChangeRequestStage,
  expected: ChangeRequestStage,
) {
  if (stored === expected) return;
  throw jsonError(409, {
    code: STAGE_CONFLICT_CODE,
    status: stored,
    message: `This change request moved on: it is ${stored} now. Reload and try again.`,
  });
}

export type ChangeEventBase = {
  workspaceId: string;
  changeRequestId: string;
  number: string;
  taskId: string;
  projectId: string;
  userId: string | null;
};

export type ChangeRequestEvent =
  | "change_request.created"
  | "change_request.updated"
  | "change_request.items_changed"
  | "change_request.stage_changed"
  | "change_request.released"
  | "change_request.deleted";

/** Ids, numbers, stages and field names only: never reasons or costs. */
export function publishChangeEvent(
  type: ChangeRequestEvent,
  base: ChangeEventBase,
  extra: Record<string, unknown> = {},
) {
  return publishEvent(type, { ...base, ...extra });
}

/** The event base of a change request, with its task's project now. */
export async function eventBase(
  changeRequestId: string,
  userId: string | null,
): Promise<ChangeEventBase | null> {
  const [row] = await db
    .select({
      workspaceId: changeRequestTable.workspaceId,
      number: changeRequestTable.number,
      taskId: changeRequestTable.taskId,
      projectId: taskTable.projectId,
    })
    .from(changeRequestTable)
    .innerJoin(taskTable, eq(taskTable.id, changeRequestTable.taskId))
    .where(eq(changeRequestTable.id, changeRequestId))
    .limit(1);
  return row ? { ...row, changeRequestId, userId } : null;
}

/**
 * Moves the task to the column that matches the stage, when the project
 * has it (the engineering change template's columns). Best effort: a
 * renamed column, a locked task or a required approval leaves the task
 * where it is; the stage is what counts.
 */
export async function moveTaskForStage(input: {
  taskId: string;
  stage: ChangeRequestStage;
  userId: string;
}) {
  const slug = STAGE_COLUMN_SLUGS[input.stage];
  if (!slug) return;
  try {
    const [task] = await db
      .select({ projectId: taskTable.projectId, status: taskTable.status })
      .from(taskTable)
      .where(eq(taskTable.id, input.taskId))
      .limit(1);
    if (!task || task.status === slug) return;
    const [column] = await db
      .select({ id: columnTable.id })
      .from(columnTable)
      .where(
        and(
          eq(columnTable.projectId, task.projectId),
          eq(columnTable.slug, slug),
        ),
      )
      .limit(1);
    if (!column) return;
    await updateTaskStatus({
      id: input.taskId,
      status: slug,
      currentUserId: input.userId,
    });
  } catch (error) {
    console.warn(
      `Change request: the task did not move to "${slug}"`,
      error instanceof Error ? error.message : error,
    );
  }
}

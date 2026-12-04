import { and, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../../database";
import { taskApprovalRequestTable, taskTable } from "../../database/schema";
import { publishEvent } from "../../events";
import { assertTaskUnlocked } from "../guards";
import { NOT_PENDING_MESSAGE } from "./decide-approval";

export const CANCEL_FORBIDDEN_MESSAGE =
  "Only the person who asked, or someone who can edit the project, can withdraw this request.";

/**
 * Withdraws the task's pending request. Allowed to its requester, or to
 * someone with project:update (`canManage`). The record stays, cancelled.
 */
async function cancelApproval(input: {
  taskId: string;
  requestId: string;
  userId: string;
  canManage: () => Promise<boolean>;
}) {
  await assertTaskUnlocked(input.taskId);

  const [request] = await db
    .select({
      id: taskApprovalRequestTable.id,
      status: taskApprovalRequestTable.status,
      requestedBy: taskApprovalRequestTable.requestedBy,
      projectId: taskTable.projectId,
    })
    .from(taskApprovalRequestTable)
    .innerJoin(taskTable, eq(taskTable.id, taskApprovalRequestTable.taskId))
    .where(
      and(
        eq(taskApprovalRequestTable.id, input.requestId),
        eq(taskApprovalRequestTable.taskId, input.taskId),
      ),
    )
    .limit(1);
  if (!request) {
    throw new HTTPException(404, { message: "Approval request not found" });
  }
  if (request.status !== "pending") {
    throw new HTTPException(409, { message: NOT_PENDING_MESSAGE });
  }
  if (request.requestedBy !== input.userId && !(await input.canManage())) {
    throw new HTTPException(403, { message: CANCEL_FORBIDDEN_MESSAGE });
  }

  const [cancelled] = await db
    .update(taskApprovalRequestTable)
    .set({
      status: "cancelled",
      cancelledBy: input.userId,
      resolvedAt: new Date(),
    })
    .where(
      and(
        eq(taskApprovalRequestTable.id, request.id),
        eq(taskApprovalRequestTable.status, "pending"),
      ),
    )
    .returning({ id: taskApprovalRequestTable.id });
  if (!cancelled) {
    throw new HTTPException(409, { message: NOT_PENDING_MESSAGE });
  }

  await publishEvent("task.approval_cancelled", {
    taskId: input.taskId,
    projectId: request.projectId,
    requestId: request.id,
    userId: input.userId,
  });
}

export default cancelApproval;

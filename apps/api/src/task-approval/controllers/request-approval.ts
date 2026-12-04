import { eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../../database";
import {
  projectTable,
  taskApprovalApproverTable,
  taskApprovalRequestTable,
  taskTable,
} from "../../database/schema";
import { publishEvent } from "../../events";
import { eligibleApprovers } from "../approvers";
import { taskFingerprint } from "../fingerprint";
import { assertTaskUnlocked } from "../guards";
import { normalizeRequiredCount } from "../state";

export const PENDING_EXISTS_MESSAGE =
  "This task already has a pending approval request. Withdraw it before asking again.";
export const INVALID_APPROVERS_MESSAGE =
  "Each approver must be a person in this workspace who can see the task's project and is allowed to change its tasks.";
export const SELF_APPROVAL_MESSAGE =
  "Ask someone else: you can't approve your own request.";

/** Approvers in the order given, without repeats. */
export function uniqueApproverIds(ids: readonly string[]): string[] {
  return [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
}

async function assertApprovers(
  projectId: string,
  approverIds: readonly string[],
): Promise<Map<string, string>> {
  const eligible = await eligibleApprovers(projectId, approverIds);
  if (approverIds.some((id) => !eligible.has(id))) {
    throw new HTTPException(400, { message: INVALID_APPROVERS_MESSAGE });
  }
  return new Map([...eligible.values()].map((row) => [row.id, row.name]));
}

function isUniqueViolation(error: unknown): boolean {
  const code =
    (error as { code?: string })?.code ??
    (error as { cause?: { code?: string } })?.cause?.code;
  return code === "23505";
}

/**
 * Asks the approvers to approve the task. One request may be pending per
 * task; the task's state now is kept with it.
 */
async function requestApproval(input: {
  taskId: string;
  userId: string;
  approverIds: string[];
  requiredCount?: number;
  ordered?: boolean;
  reason: string;
}) {
  const [task] = await db
    .select({
      id: taskTable.id,
      projectId: taskTable.projectId,
      workspaceId: projectTable.workspaceId,
    })
    .from(taskTable)
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(eq(taskTable.id, input.taskId))
    .limit(1);
  if (!task) throw new HTTPException(404, { message: "Task not found" });

  await assertTaskUnlocked(task.id);

  const approverIds = uniqueApproverIds(input.approverIds);
  if (approverIds.length === 0) {
    throw new HTTPException(400, { message: INVALID_APPROVERS_MESSAGE });
  }
  // An approval record means someone other than the requester agreed.
  if (approverIds.includes(input.userId)) {
    throw new HTTPException(400, { message: SELF_APPROVAL_MESSAGE });
  }
  const names = await assertApprovers(task.projectId, approverIds);

  const fingerprint = await taskFingerprint(task.id);
  if (!fingerprint) throw new HTTPException(404, { message: "Task not found" });

  const requiredCount = normalizeRequiredCount(
    input.requiredCount,
    approverIds.length,
  );
  const ordered = input.ordered ?? false;

  let requestId: string;
  try {
    requestId = await db.transaction(async (tx) => {
      const [request] = await tx
        .insert(taskApprovalRequestTable)
        .values({
          taskId: task.id,
          requestedBy: input.userId,
          reason: input.reason,
          requiredCount,
          ordered,
          fingerprint,
        })
        .returning({ id: taskApprovalRequestTable.id });
      if (!request) throw new Error("Failed to create the approval request");
      await tx.insert(taskApprovalApproverTable).values(
        approverIds.map((userId, position) => ({
          requestId: request.id,
          userId,
          userName: names.get(userId) ?? "",
          position,
        })),
      );
      return request.id;
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new HTTPException(409, { message: PENDING_EXISTS_MESSAGE });
    }
    throw error;
  }

  await publishEvent("task.approval_requested", {
    taskId: task.id,
    projectId: task.projectId,
    workspaceId: task.workspaceId,
    requestId,
    userId: input.userId,
    // Who is asked now: everyone, or only the first for an ordered request.
    notifyIds: ordered ? approverIds.slice(0, 1) : approverIds,
    approverIds,
    requiredCount,
    ordered,
    reason: input.reason,
  });

  return requestId;
}

export default requestApproval;

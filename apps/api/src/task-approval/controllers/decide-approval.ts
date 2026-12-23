import { and, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  approvedRecordOf,
  auditSelfApproval,
  POLICY_CHANGED_MESSAGE,
  SELF_NEEDS_SESSION_MESSAGE,
  SIGNATURE_NEEDS_OTHER_MESSAGE,
  taskSelfApproval,
  writeSelfApproval,
} from "../../approval-policy/self-approval";
import db from "../../database";
import {
  columnTable,
  taskApprovalApproverTable,
  taskApprovalRequestTable,
  taskTable,
} from "../../database/schema";
import { publishEvent } from "../../events";
import { eligibleApprovers } from "../approvers";
import { taskFingerprint } from "../fingerprint";
import { assertTaskUnlocked } from "../guards";
import {
  type ApprovalDecision,
  approversWhoseTurn,
  canDecideNow,
  fingerprintToken,
  resolveApprovalStatus,
} from "../state";

export const NOT_PENDING_MESSAGE =
  "This approval request is no longer pending.";
export const NOT_APPROVER_MESSAGE =
  "Only the people asked to approve can decide.";
export const NOT_YOUR_TURN_MESSAGE =
  "It is not your turn yet: this request is decided in order.";
export const SELF_DECISION_MESSAGE =
  "Someone else can approve this now, so you can't approve your own request. Withdraw it and ask again.";
export const APPROVER_RIGHTS_MESSAGE =
  "Approvers need permission to change this project's tasks.";
export const TASK_CHANGED_MESSAGE =
  "The task changed after you opened it. Review the current version and decide again.";

/**
 * Records the caller's decision on the task's pending request. The request
 * row is locked for the write, so concurrent decisions resolve it once.
 */
async function decideApproval(input: {
  taskId: string;
  requestId: string;
  userId: string;
  decision: ApprovalDecision;
  comment?: string;
  /** What the approver saw (fingerprintToken); refused when it differs. */
  expectedFingerprint?: string;
  /** False for an API key: it can't approve its owner's own request. */
  userSession?: boolean;
}) {
  await assertTaskUnlocked(input.taskId);

  const fingerprint = await taskFingerprint(input.taskId);
  const [placement] = await db
    .select({
      projectId: taskTable.projectId,
      columnName: columnTable.name,
    })
    .from(taskTable)
    .leftJoin(columnTable, eq(columnTable.id, taskTable.columnId))
    .where(eq(taskTable.id, input.taskId))
    .limit(1);
  if (!fingerprint || !placement) {
    throw new HTTPException(404, { message: "Task not found" });
  }
  // Rights checked when the request was made can be taken away since.
  const eligible = await eligibleApprovers(placement.projectId, [input.userId]);
  if (!eligible.has(input.userId)) {
    throw new HTTPException(403, { message: APPROVER_RIGHTS_MESSAGE });
  }
  if (
    input.expectedFingerprint !== undefined &&
    input.expectedFingerprint !== fingerprintToken(fingerprint)
  ) {
    throw new HTTPException(409, { message: TASK_CHANGED_MESSAGE });
  }

  const outcome = await db.transaction(async (tx) => {
    const [request] = await tx
      .select({
        id: taskApprovalRequestTable.id,
        status: taskApprovalRequestTable.status,
        requiredCount: taskApprovalRequestTable.requiredCount,
        ordered: taskApprovalRequestTable.ordered,
        requestedBy: taskApprovalRequestTable.requestedBy,
        policyId: taskApprovalRequestTable.policyId,
      })
      .from(taskApprovalRequestTable)
      .where(
        and(
          eq(taskApprovalRequestTable.id, input.requestId),
          eq(taskApprovalRequestTable.taskId, input.taskId),
        ),
      )
      .for("update")
      .limit(1);
    if (!request) {
      throw new HTTPException(404, { message: "Approval request not found" });
    }
    if (request.status !== "pending") {
      throw new HTTPException(409, { message: NOT_PENDING_MESSAGE });
    }

    const approvers = (
      await tx
        .select({
          id: taskApprovalApproverTable.id,
          userId: taskApprovalApproverTable.userId,
          position: taskApprovalApproverTable.position,
          decision: taskApprovalApproverTable.decision,
        })
        .from(taskApprovalApproverTable)
        .where(eq(taskApprovalApproverTable.requestId, request.id))
    ).map((approver) => ({
      ...approver,
      decision: approver.decision as ApprovalDecision | null,
    }));

    const mine = approvers.find((approver) => approver.userId === input.userId);
    if (!mine) throw new HTTPException(403, { message: NOT_APPROVER_MESSAGE });
    if (mine.decision !== null) {
      throw new HTTPException(409, {
        message: "You have already decided on this request.",
      });
    }
    if (!canDecideNow(approvers, request.ordered, input.userId)) {
      throw new HTTPException(409, { message: NOT_YOUR_TURN_MESSAGE });
    }

    // Asked for and approved by one person: only while nobody else can.
    let alone = null;
    if (input.decision === "approved" && request.requestedBy === input.userId) {
      const answer = await taskSelfApproval(tx, {
        taskId: input.taskId,
        userId: input.userId,
        policyId: request.policyId,
      });
      if (answer === "only_you" && input.userSession === false) {
        throw new HTTPException(403, { message: SELF_NEEDS_SESSION_MESSAGE });
      }
      if (answer !== "only_you") {
        throw new HTTPException(403, {
          message:
            answer === "signature"
              ? SIGNATURE_NEEDS_OTHER_MESSAGE
              : answer === "no_policy"
                ? POLICY_CHANGED_MESSAGE
                : SELF_DECISION_MESSAGE,
        });
      }
      alone = await approvedRecordOf(tx, input.taskId);
      if (alone) await writeSelfApproval(tx, alone, input.userId);
    }

    const now = new Date();
    await tx
      .update(taskApprovalApproverTable)
      .set({
        decision: input.decision,
        comment: input.comment?.trim() ? input.comment.trim() : null,
        decidedAt: now,
        fingerprint,
        statusName: placement.columnName ?? null,
      })
      .where(eq(taskApprovalApproverTable.id, mine.id));

    const after = approvers.map((approver) =>
      approver.id === mine.id
        ? { ...approver, decision: input.decision }
        : approver,
    );
    const status = resolveApprovalStatus(request.requiredCount, after);
    if (status !== "pending") {
      await tx
        .update(taskApprovalRequestTable)
        .set({
          status,
          resolvedAt: now,
          approvedFingerprint: status === "approved" ? fingerprint : null,
        })
        .where(eq(taskApprovalRequestTable.id, request.id));
    }

    // An ordered request moves on to the next approver.
    const nextIds =
      status === "pending" && request.ordered
        ? approversWhoseTurn(after, true)
            .map((approver) => approver.userId)
            .filter((id): id is string => Boolean(id))
        : [];

    return { status, requestedBy: request.requestedBy, nextIds, alone };
  });

  if (outcome.alone) await auditSelfApproval(outcome.alone, input.userId);

  await publishEvent("task.approval_decided", {
    taskId: input.taskId,
    projectId: placement.projectId,
    requestId: input.requestId,
    userId: input.userId,
    decision: input.decision,
    comment: input.comment?.trim() || null,
    status: outcome.status,
    notifyIds: outcome.nextIds,
  });

  if (outcome.status !== "pending") {
    // The hook automation and integrations can use: "approval granted" or
    // "approval rejected / changes requested".
    await publishEvent("task.approval_resolved", {
      taskId: input.taskId,
      projectId: placement.projectId,
      requestId: input.requestId,
      userId: input.userId,
      outcome: outcome.status,
      requestedBy: outcome.requestedBy,
    });
  }

  return outcome.status;
}

export default decideApproval;

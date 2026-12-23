import { and, count, desc, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  requestRecordApproval,
  requiredApprovalsFor,
} from "../approval-policy/service";
import db from "../database";
import {
  changeRequestItemTable,
  changeRequestTable,
  taskApprovalRequestTable,
  taskTable,
} from "../database/schema";
import { jsonError } from "../item-method/errors";
import cancelApproval from "../task-approval/controllers/cancel-approval";
import requestApproval from "../task-approval/controllers/request-approval";
import { assertTransition } from "../utils/posting/status-machine";
import { CHANGE_REQUEST_NOT_FOUND, loadChangeRequest } from "./access";
import {
  assertExpectedStage,
  eventBase,
  lockChangeRequest,
  moveTaskForStage,
  publishChangeEvent,
} from "./core";
import { writeHistory } from "./platform";
import type { StageRouteAction } from "./stages";
import { changeRequestMachine } from "./stages";
import { CHANGE_REQUEST_RECORD_TYPE, type ChangeRequestStage } from "./types";

// Stage moves. Engineering content is frozen in review and approved (the
// method lock reads the stage). Approval is the task's own approval request:
// submitting asks the named approvers, or the workspace's approval policy
// for change requests; only an approved request moves the change request to
// approved (the subscriber below). Every move is a compare-and-swap on the
// stage the caller saw, under the change request's row lock.

export const APPROVERS_REQUIRED_CODE = "APPROVERS_REQUIRED";
export const NO_ITEMS_CODE = "NO_ITEMS";
export const APPROVAL_POLICY_APPLIES_CODE = "APPROVAL_POLICY_APPLIES";

export type ApprovalInput = {
  approverIds: string[];
  requiredCount?: number;
  ordered?: boolean;
  reason: string;
};

async function pendingRequestId(taskId: string) {
  const [row] = await db
    .select({ id: taskApprovalRequestTable.id })
    .from(taskApprovalRequestTable)
    .where(
      and(
        eq(taskApprovalRequestTable.taskId, taskId),
        eq(taskApprovalRequestTable.status, "pending"),
      ),
    )
    .orderBy(desc(taskApprovalRequestTable.createdAt))
    .limit(1);
  return row?.id ?? null;
}

async function withdraw(taskId: string, requestId: string, userId: string) {
  try {
    await cancelApproval({
      taskId,
      requestId,
      userId,
      // The stage move was allowed; its approval round ends with it.
      canManage: async () => true,
    });
  } catch (error) {
    console.warn(
      "Change request: the approval request was not withdrawn",
      error instanceof Error ? error.message : error,
    );
  }
}

/**
 * Opens the approval request a submit needs. When a policy covers change
 * requests, the policy picks the approvers: approvers named by the submitter
 * are refused, and a pending request opened some other way is never reused
 * (the approval engine refuses a second pending request with 409). Without a
 * policy the submitter names the approvers, or a pending request is reused.
 */
async function openApproval(input: {
  workspaceId: string;
  changeRequestId: string;
  taskId: string;
  number: string;
  userId: string;
  approval?: ApprovalInput;
}): Promise<{ requestId: string; created: boolean }> {
  const policy = await requiredApprovalsFor(db, {
    workspaceId: input.workspaceId,
    recordType: CHANGE_REQUEST_RECORD_TYPE,
  });
  if (policy && input.approval) {
    throw jsonError(422, {
      code: APPROVAL_POLICY_APPLIES_CODE,
      message:
        "An approval policy picks who approves change requests in this workspace. Send it for review without naming approvers.",
    });
  }
  if (!policy) {
    const pending = await pendingRequestId(input.taskId);
    if (pending) return { requestId: pending, created: false };
  }
  if (input.approval) {
    const requestId = await requestApproval({
      taskId: input.taskId,
      userId: input.userId,
      approverIds: input.approval.approverIds,
      requiredCount: input.approval.requiredCount,
      ordered: input.approval.ordered,
      reason: input.approval.reason,
    });
    return { requestId, created: true };
  }
  const [task] = await db
    .select({ title: taskTable.title })
    .from(taskTable)
    .where(eq(taskTable.id, input.taskId))
    .limit(1);
  const result = await requestRecordApproval({
    workspaceId: input.workspaceId,
    recordType: CHANGE_REQUEST_RECORD_TYPE,
    recordId: input.changeRequestId,
    taskId: input.taskId,
    requestedBy: input.userId,
    reason: `${input.number} ${task?.title ?? ""}`.trim(),
  });
  if (!result.required) {
    throw jsonError(422, {
      code: APPROVERS_REQUIRED_CODE,
      message:
        "Name who approves this change request. No approval policy covers change requests in this workspace.",
    });
  }
  return { requestId: result.requestId, created: true };
}

/** The CAS write of one stage move, inside the caller's transaction. */
async function writeStage(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  input: {
    id: string;
    workspaceId: string;
    from: ChangeRequestStage;
    to: ChangeRequestStage;
    action: string;
    actorId: string | null;
    /** Set on submit: the request whose decision may move the stage. */
    approvalRequestId?: string;
    extra?: Record<string, unknown>;
  },
) {
  const [updated] = await tx
    .update(changeRequestTable)
    .set({
      stage: input.to,
      stageChangedAt: new Date(),
      updatedAt: new Date(),
      ...(input.approvalRequestId
        ? { approvalRequestId: input.approvalRequestId }
        : {}),
    })
    .where(
      and(
        eq(changeRequestTable.id, input.id),
        eq(changeRequestTable.stage, input.from),
      ),
    )
    .returning({ id: changeRequestTable.id });
  if (!updated) {
    // Under the row lock this can't happen; kept as the CAS's last word.
    throw jsonError(409, {
      code: "STATUS_CONFLICT",
      message: "This change request moved on. Reload and try again.",
    });
  }
  await writeHistory(tx, {
    workspaceId: input.workspaceId,
    changeRequestId: input.id,
    action: "stage_changed",
    actorId: input.actorId,
    changes: {
      stage: { from: input.from, to: input.to },
      action: input.action,
      ...(input.extra ?? {}),
    },
  });
}

export async function changeStage(input: {
  changeRequestId: string;
  userId: string;
  action: StageRouteAction;
  expectedStage: ChangeRequestStage;
  approval?: ApprovalInput;
}) {
  const current = await loadChangeRequest(input.changeRequestId);
  if (!current)
    throw new HTTPException(404, { message: CHANGE_REQUEST_NOT_FOUND });
  assertExpectedStage(current.stage, input.expectedStage);
  assertTransition(changeRequestMachine, current.stage, input.action);
  if (input.approval && input.action !== "submit") {
    throw new HTTPException(400, {
      message: "approval: only a submit asks for approval",
    });
  }

  let approval: { requestId: string; created: boolean } | null = null;
  if (input.action === "submit") {
    const [items] = await db
      .select({ count: count() })
      .from(changeRequestItemTable)
      .where(eq(changeRequestItemTable.changeRequestId, current.id));
    if ((items?.count ?? 0) === 0) {
      throw jsonError(422, {
        code: NO_ITEMS_CODE,
        message: "Add at least one affected item before sending it for review.",
      });
    }
    approval = await openApproval({
      workspaceId: current.workspaceId,
      changeRequestId: current.id,
      taskId: current.taskId,
      number: current.number,
      userId: input.userId,
      approval: input.approval,
    });
  }

  let to: ChangeRequestStage;
  try {
    to = await db.transaction(async (tx) => {
      const cr = await lockChangeRequest(tx, input.changeRequestId);
      assertExpectedStage(cr.stage, input.expectedStage);
      const next = assertTransition(
        changeRequestMachine,
        cr.stage,
        input.action,
      );
      await writeStage(tx, {
        id: cr.id,
        workspaceId: cr.workspaceId,
        from: cr.stage,
        to: next,
        action: input.action,
        actorId: input.userId,
        approvalRequestId: approval?.requestId,
        extra: approval ? { approvalRequestId: approval.requestId } : {},
      });
      return next;
    });
  } catch (error) {
    // The move lost a race: a request this submit opened is withdrawn.
    if (approval?.created) {
      await withdraw(current.taskId, approval.requestId, input.userId);
    }
    throw error;
  }

  // Leaving review ends its approval round.
  if (input.action === "back_to_draft" || input.action === "cancel") {
    const pending = await pendingRequestId(current.taskId);
    if (pending) await withdraw(current.taskId, pending, input.userId);
  }
  await announceStage(
    current.id,
    input.userId,
    current.stage,
    to,
    input.action,
  );
  return to;
}

async function announceStage(
  changeRequestId: string,
  userId: string | null,
  from: ChangeRequestStage,
  to: ChangeRequestStage,
  action: string,
) {
  const base = await eventBase(changeRequestId, userId);
  if (!base) return;
  await publishChangeEvent("change_request.stage_changed", base, {
    from,
    to,
    action,
  });
  if (userId)
    await moveTaskForStage({ taskId: base.taskId, stage: to, userId });
}

/**
 * The task's approval request ended. Approved moves a change request in
 * review to approved; "changes requested" and "rejected" send it back to
 * draft, so the engineers can change it and ask again (or cancel it). The
 * history keeps which outcome it was.
 */
export async function onApprovalResolved(data: {
  taskId?: string;
  requestId?: string;
  userId?: string;
  outcome?: string;
}) {
  if (!data.taskId || !data.requestId) return;
  const action =
    data.outcome === "approved"
      ? ("approve" as const)
      : data.outcome === "changes_requested" || data.outcome === "rejected"
        ? ("back_to_draft" as const)
        : null;
  if (!action) return;
  const [cr] = await db
    .select({ id: changeRequestTable.id })
    .from(changeRequestTable)
    .where(eq(changeRequestTable.taskId, data.taskId))
    .limit(1);
  if (!cr) return;
  const moved = await db.transaction(async (tx) => {
    const locked = await lockChangeRequest(tx, cr.id);
    // Only a decision on the request the submit stored counts, and only
    // while in review. No stored id (its request was deleted) matches none.
    if (locked.stage !== "in_review") return null;
    if (locked.approvalRequestId !== data.requestId) return null;
    const to = assertTransition(changeRequestMachine, locked.stage, action);
    await writeStage(tx, {
      id: locked.id,
      workspaceId: locked.workspaceId,
      from: locked.stage,
      to,
      action,
      actorId: data.userId ?? null,
      extra: { approvalRequestId: data.requestId, outcome: data.outcome },
    });
    return { from: locked.stage, to };
  });
  if (moved) {
    await announceStage(
      cr.id,
      data.userId ?? null,
      moved.from,
      moved.to,
      action,
    );
  }
}

import { and, eq, isNull, sql } from "drizzle-orm";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import {
  NO_ELIGIBLE_APPROVER_MESSAGE,
  type RequiredApprovals,
  registerApprovalRecordType,
  requestRecordApproval,
  requiredApprovalsFor,
} from "../approval-policy/service";
import db from "../database";
import {
  columnTable,
  projectTable,
  type SupplierStatus,
  supplierTable,
  taskApprovalRequestTable,
  taskTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { publishPurchasingChange, recordEvent } from "../purchasing/platform";
import { PURCHASING_APP_KEY, SUPPLIER_RECORD_TYPE } from "../purchasing/types";
import { createTaskFromRecord } from "../record-link/service";
import { taskColumnJoin } from "../task/scope";
import { eligibleApprovers } from "../task-approval/approvers";
import cancelApproval from "../task-approval/controllers/cancel-approval";
import { assertPreflight, type Transaction } from "../utils/posting";
import { assertTransition } from "../utils/posting/status-machine";
import { assertProjectPermission } from "../utils/project-permission-probe";
import { cleanLine } from "./clean";
import { loadSupplier, type SupplierRow } from "./lookup";
import { notifySupplierApprovers } from "./notify";
import { liveProject, loadPurchasingSettings } from "./settings";
import {
  lockSupplier,
  type SupplierAction,
  supplierMachine,
} from "./suppliers";

// Status moves and approval. With an approval policy for suppliers, the
// policy's approvers decide on a task in the approval project, and nobody
// approves by hand: that would go around the policy. Without one, a person
// with supplier:approve decides on the supplier itself.

registerApprovalRecordType({
  type: SUPPLIER_RECORD_TYPE,
  appKey: PURCHASING_APP_KEY,
  hasAmount: false,
});

async function withdrawRequest(
  supplier: Pick<SupplierRow, "approvalTaskId" | "approvalRequestId">,
  userId: string,
) {
  if (!supplier.approvalTaskId || !supplier.approvalRequestId) return;
  try {
    await cancelApproval({
      taskId: supplier.approvalTaskId,
      requestId: supplier.approvalRequestId,
      userId,
      // The supplier's own move was allowed; its request ends with it.
      canManage: async () => true,
    });
  } catch (error) {
    // Decided or withdrawn already: nothing is left to withdraw.
    console.warn(
      "Supplier: the approval request was not withdrawn",
      error instanceof Error ? error.message : error,
    );
  }
}

/** The supplier's earlier approval task, when it can carry a new request. */
async function reusableTask(taskId: string | null, projectId: string) {
  if (!taskId) return null;
  const [task] = await db
    .select({ id: taskTable.id })
    .from(taskTable)
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .leftJoin(columnTable, taskColumnJoin)
    .where(
      and(
        eq(taskTable.id, taskId),
        eq(taskTable.projectId, projectId),
        isNull(taskTable.deletedAt),
        isNull(taskTable.archivedAt),
        sql`coalesce(${columnTable.group}, 'unstarted') not in ('completed', 'cancelled')`,
      ),
    )
    .limit(1);
  return task?.id ?? null;
}

/** Opens the approval request the policy asks for, on a task. */
async function openRequest(
  c: Context,
  supplier: SupplierRow,
  userId: string,
  policy: RequiredApprovals,
): Promise<{ taskId: string; requestId: string }> {
  const settings = await loadPurchasingSettings(db, supplier.workspaceId);
  const project = await liveProject(
    db,
    supplier.workspaceId,
    settings.approvalProjectId,
  );
  if (!project) {
    assertPreflight([
      {
        code: "approval_project_missing",
        severity: "block",
        message:
          "Suppliers need approval here, and the approval runs on a task. Choose the project for approval tasks in the Purchasing settings first.",
      },
    ]);
    throw new Error("unreachable");
  }
  await assertProjectPermission(
    c,
    project.id,
    { task: ["create"] },
    {
      notFound: "You can't see the project where approval tasks are created",
      forbidden:
        "You can't create tasks in the project where approvals are asked",
    },
  );
  // Checked before the task exists, so a refusal leaves no task behind.
  const others = policy.approverIds.filter((id) => id !== userId);
  if ((await eligibleApprovers(project.id, others)).size === 0) {
    throw new HTTPException(409, { message: NO_ELIGIBLE_APPROVER_MESSAGE });
  }
  let taskId = await reusableTask(supplier.approvalTaskId, project.id);
  if (!taskId) {
    const task = await createTaskFromRecord({
      workspaceId: supplier.workspaceId,
      recordType: SUPPLIER_RECORD_TYPE,
      recordId: supplier.id,
      projectId: project.id,
      userId,
      title: `${supplier.number} ${supplier.name}`,
    });
    taskId = task.id;
    // Kept even if the request below fails, so a retry uses the same task.
    await db
      .update(supplierTable)
      .set({ approvalTaskId: taskId })
      .where(eq(supplierTable.id, supplier.id));
  }
  const result = await requestRecordApproval({
    workspaceId: supplier.workspaceId,
    recordType: SUPPLIER_RECORD_TYPE,
    recordId: supplier.id,
    taskId,
    requestedBy: userId,
    reason: `${supplier.number} ${supplier.name}`,
  });
  if (!result.required) {
    throw new HTTPException(409, {
      message: "The approval policy changed. Try again.",
    });
  }
  return { taskId, requestId: result.requestId };
}

/** Writes one status move on the locked row, with its history. */
async function writeMove(
  tx: Transaction,
  supplier: SupplierRow,
  input: {
    action: SupplierAction | "changes_requested";
    to: SupplierStatus;
    actorId: string | null;
    note?: string | null;
    request?: { taskId: string; requestId: string } | null;
  },
) {
  const approves = input.action === "approve";
  const losesApproval =
    supplier.approvedAt !== null &&
    (input.to === "inactive" || input.to === "rejected");
  await tx
    .update(supplierTable)
    .set({
      status: input.to,
      ...(approves
        ? { approvedAt: new Date(), approvedBy: input.actorId }
        : losesApproval
          ? { approvedAt: null, approvedBy: null }
          : {}),
      ...(input.request
        ? {
            approvalTaskId: input.request.taskId,
            approvalRequestId: input.request.requestId,
          }
        : // Any other move ends the request it waited for.
          { approvalRequestId: null }),
      updatedBy: input.actorId,
      updatedAt: new Date(),
    })
    .where(eq(supplierTable.id, supplier.id));
  await recordEvent(tx, {
    workspaceId: supplier.workspaceId,
    recordType: SUPPLIER_RECORD_TYPE,
    recordId: supplier.id,
    // Approving a supplier already in use changes no status.
    action: approves ? "approved" : "status_changed",
    actorId: input.actorId,
    changes: {
      ...(supplier.status === input.to
        ? {}
        : { status: { from: supplier.status, to: input.to } }),
      action: input.action,
      ...(losesApproval ? { approvalRemoved: true } : {}),
      ...(input.note ? { note: input.note } : {}),
    },
  });
}

async function announceMove(
  supplier: SupplierRow,
  userId: string | null,
  to: SupplierStatus,
  action: string,
) {
  await publishEvent("supplier.status_changed", {
    workspaceId: supplier.workspaceId,
    supplierId: supplier.id,
    number: supplier.number,
    userId,
    from: supplier.status,
    to,
    action,
  });
  await publishPurchasingChange({
    workspaceId: supplier.workspaceId,
    recordType: SUPPLIER_RECORD_TYPE,
    recordId: supplier.id,
  });
}

/**
 * One status move asked for by a person. The route checked supplier:update,
 * and supplier:approve for approve and reject.
 */
export async function moveSupplier(
  c: Context,
  input: {
    workspaceId: string;
    supplierId: string;
    userId: string;
    action: SupplierAction;
    note?: string | null;
  },
): Promise<void> {
  const { workspaceId, supplierId, userId, action } = input;
  await settleSupplierApproval(workspaceId, supplierId);
  const current = await loadSupplier(db, workspaceId, supplierId);
  assertTransition(supplierMachine, current.status, action);
  const note = cleanLine(input.note, "note", 500);

  const policy =
    action === "approve" || action === "submit"
      ? await requiredApprovalsFor(db, {
          workspaceId,
          recordType: SUPPLIER_RECORD_TYPE,
        })
      : null;
  if (action === "approve" && policy) {
    assertPreflight([
      {
        code: "supplier_approval_policy",
        severity: "block",
        message: `The approval policy "${policy.policyName}" decides about suppliers. Ask for approval instead.`,
        values: { policy: policy.policyName },
      },
    ]);
  }
  if ((action === "approve" || action === "submit") && current.approvedAt) {
    throw new HTTPException(409, {
      message: "This supplier is approved already",
    });
  }
  const request =
    action === "submit" && policy
      ? await openRequest(c, current, userId, policy)
      : null;

  let before: SupplierRow;
  let to: SupplierStatus;
  try {
    [before, to] = await db.transaction(async (tx) => {
      const locked = await lockSupplier(tx, workspaceId, supplierId);
      const next = assertTransition(supplierMachine, locked.status, action);
      await writeMove(tx, locked, {
        action,
        to: next,
        actorId: userId,
        note,
        request,
      });
      return [locked, next] as const;
    });
  } catch (error) {
    // Someone moved the supplier first: the request this opened is void.
    if (request) {
      await withdrawRequest(
        {
          approvalTaskId: request.taskId,
          approvalRequestId: request.requestId,
        },
        userId,
      );
    }
    throw error;
  }
  if (action !== "submit" && before.approvalRequestId) {
    await withdrawRequest(before, userId);
  }
  await announceMove(before, userId, to, action);
  if (action === "submit" && !policy) {
    await notifySupplierApprovers(before, userId);
  }
}

/** What a finished request does to the supplier that waited for it. */
function moveForOutcome(outcome: string | undefined) {
  switch (outcome) {
    case "approved":
      return { action: "approve", to: "active" } as const;
    case "rejected":
      return { action: "reject", to: "rejected" } as const;
    case "changes_requested":
      return { action: "changes_requested", to: "active" } as const;
    case "cancelled":
      return { action: "withdraw", to: "active" } as const;
    default:
      return null;
  }
}

/**
 * The approval request on a supplier's task ended. Only the request the
 * supplier stored counts, and only while it waits: another request opened on
 * the same task, with other approvers, decides nothing here.
 */
export async function onSupplierApprovalEnded(data: {
  requestId?: string;
  userId?: string | null;
  outcome?: string;
}): Promise<void> {
  const move = moveForOutcome(data.outcome);
  if (!data.requestId || !move) return;
  const [found] = await db
    .select({ id: supplierTable.id, workspaceId: supplierTable.workspaceId })
    .from(supplierTable)
    .where(eq(supplierTable.approvalRequestId, data.requestId))
    .limit(1);
  if (!found) return;
  const before = await db.transaction(async (tx) => {
    const locked = await lockSupplier(tx, found.workspaceId, found.id);
    if (
      locked.status !== "pending" ||
      locked.approvalRequestId !== data.requestId
    ) {
      return null;
    }
    await writeMove(tx, locked, { ...move, actorId: data.userId ?? null });
    return locked;
  });
  if (before) {
    await announceMove(before, data.userId ?? null, move.to, move.action);
  }
}

/**
 * Catches up with a decision whose event was lost (a restart between the
 * decision and its subscriber): the stored request is the truth.
 */
export async function settleSupplierApproval(
  workspaceId: string,
  supplierId: string,
): Promise<void> {
  const [row] = await db
    .select({
      requestId: taskApprovalRequestTable.id,
      outcome: taskApprovalRequestTable.status,
    })
    .from(supplierTable)
    .innerJoin(
      taskApprovalRequestTable,
      eq(taskApprovalRequestTable.id, supplierTable.approvalRequestId),
    )
    .where(
      and(
        eq(supplierTable.id, supplierId),
        eq(supplierTable.workspaceId, workspaceId),
        eq(supplierTable.status, "pending"),
      ),
    )
    .limit(1);
  if (row && row.outcome !== "pending") await onSupplierApprovalEnded(row);
}

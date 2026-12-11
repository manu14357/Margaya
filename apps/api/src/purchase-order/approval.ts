import { and, eq, isNull, lt } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  type Executor,
  NO_ELIGIBLE_APPROVER_MESSAGE,
  registerApprovalRecordType,
  requestRecordApproval,
  requiredApprovalsFor,
} from "../approval-policy/service";
import db from "../database";
import {
  projectTable,
  purchaseOrderTable,
  taskApprovalRequestTable,
  taskTable,
} from "../database/schema";
import {
  PURCHASE_ORDER_RECORD_TYPE,
  PURCHASING_APP_KEY,
} from "../purchasing/types";
import { createTaskFromRecord } from "../record-link/service";
import { eligibleApprovers } from "../task-approval/approvers";
import cancelApproval from "../task-approval/controllers/cancel-approval";
import { lockedTaskIds } from "../task-approval/guards";
import type { PostingContext, PostingProblem } from "../utils/posting";
import {
  assertAllowed,
  type OrderCall,
  onOrder,
  publishStatusChange,
} from "./action";
import {
  announceOrder,
  loadOrder,
  loadPurchasingRules,
  type OrderRow,
  orderHistory,
  saveOrder,
} from "./core";

// Approval of a purchase order. A policy names the approvers; the approval
// runs on a task, which needs a project to live in. The order is claimed
// (status in_approval) before the task and the request are made, so two
// people can't ask twice; when asking fails, the order goes back. The
// decision itself is handled in decision.ts. The task never names an amount:
// approvers open the order, where their role decides what they see.

registerApprovalRecordType({
  type: PURCHASE_ORDER_RECORD_TYPE,
  appKey: PURCHASING_APP_KEY,
  hasAmount: true,
});

async function approvalProject(
  executor: Executor,
  workspaceId: string,
): Promise<string | null> {
  const { approvalProjectId } = await loadPurchasingRules(
    executor,
    workspaceId,
  );
  if (!approvalProjectId) return null;
  const [project] = await executor
    .select({ id: projectTable.id })
    .from(projectTable)
    .where(
      and(
        eq(projectTable.id, approvalProjectId),
        eq(projectTable.workspaceId, workspaceId),
        isNull(projectTable.archivedAt),
        isNull(projectTable.deletedAt),
      ),
    )
    .limit(1);
  return project?.id ?? null;
}

/** What stops asking for approval: no project to keep its task in. */
export async function approvalProblems(
  workspaceId: string,
  executor: Executor = db,
): Promise<PostingProblem[]> {
  if (await approvalProject(executor, workspaceId)) return [];
  return [
    {
      code: "approval_project_missing",
      severity: "block",
      message:
        "This order needs approval, but no project is set for the approval tasks. An admin sets one in the Purchasing settings.",
    },
  ];
}

/** The task of an earlier round, while it can still carry an approval. */
async function earlierTask(
  order: OrderRow,
  projectId: string,
): Promise<string | null> {
  if (!order.approvalTaskId) return null;
  const [task] = await db
    .select({ id: taskTable.id, projectId: taskTable.projectId })
    .from(taskTable)
    .where(
      and(eq(taskTable.id, order.approvalTaskId), isNull(taskTable.deletedAt)),
    )
    .limit(1);
  if (!task || task.projectId !== projectId) return null;
  return (await lockedTaskIds([task.id])).has(task.id) ? null : task.id;
}

async function withdrawRequest(
  taskId: string | null,
  requestId: string | null,
  userId: string,
) {
  if (!taskId || !requestId) return;
  try {
    await cancelApproval({
      taskId,
      requestId,
      userId,
      // Taking the order back was allowed; its approval ends with it.
      canManage: async () => true,
    });
  } catch {
    // Decided or withdrawn already: there is nothing left to take back.
  }
}

/** Back to where it was before it was sent for approval. */
export async function leaveApproval(
  context: PostingContext,
  order: OrderRow,
  userId: string | null,
  action: string,
  changes?: Record<string, unknown>,
): Promise<OrderRow> {
  const { order: saved } = await saveOrder(context.tx, order, {
    // A changed order is open again, still with its unfinished change.
    status: order.amending ? "released" : "draft",
    approvalRequestId: null,
  });
  await orderHistory(context.tx, order, action, userId, changes);
  announceOrder(context, saved);
  publishStatusChange(context, order, saved, userId);
  return saved;
}

async function openRequest(order: OrderRow, userId: string) {
  const { workspaceId } = order;
  const projectId = await approvalProject(db, workspaceId);
  const amount = { amount: order.total, currency: order.currency };
  const required = await requiredApprovalsFor(db, {
    workspaceId,
    recordType: PURCHASE_ORDER_RECORD_TYPE,
    ...amount,
  });
  if (!projectId || !required) {
    throw new HTTPException(409, {
      message: "The approval settings changed meanwhile. Try again.",
    });
  }
  // Before the task exists, so a policy that names nobody leaves none behind.
  const candidates = required.approverIds.filter((id) => id !== userId);
  if ((await eligibleApprovers(projectId, candidates)).size === 0) {
    throw new HTTPException(409, { message: NO_ELIGIBLE_APPROVER_MESSAGE });
  }
  const taskId =
    (await earlierTask(order, projectId)) ??
    (
      await createTaskFromRecord({
        workspaceId,
        recordType: PURCHASE_ORDER_RECORD_TYPE,
        recordId: order.id,
        projectId,
        userId,
        title: `Approve purchase order ${order.number}`,
      })
    ).id;
  const approval = await requestRecordApproval({
    workspaceId,
    recordType: PURCHASE_ORDER_RECORD_TYPE,
    recordId: order.id,
    taskId,
    requestedBy: userId,
    reason: order.changeReason
      ? `${order.number}: ${order.changeReason}`
      : order.number,
    ...amount,
  });
  if (!approval.required) {
    throw new HTTPException(409, {
      message: "The approval settings changed meanwhile. Try again.",
    });
  }
  return { taskId, requestId: approval.requestId };
}

/**
 * Opens the approval of an order that was just claimed for it. Puts the
 * order back and rethrows when nobody can be asked.
 */
export async function askForApproval(call: OrderCall): Promise<void> {
  const order = await loadOrder(db, call.workspaceId, call.orderId);
  if (order.status !== "in_approval" || order.approvalRequestId) return;
  let request: { taskId: string; requestId: string };
  try {
    request = await openRequest(order, call.userId);
  } catch (error) {
    await onOrder(call, "order_approval_failed", async (locked, _, context) => {
      if (locked.status !== "in_approval" || locked.approvalRequestId) return;
      await leaveApproval(context, locked, call.userId, "approval_not_asked");
    });
    throw error;
  }
  const { result: kept } = await onOrder(
    call,
    "order_approval_asked",
    async (locked, _, context) => {
      // Taken back in the moment between: the request goes again.
      if (locked.status !== "in_approval" || locked.approvalRequestId) {
        return false;
      }
      await saveOrder(context.tx, locked, {
        approvalTaskId: request.taskId,
        approvalRequestId: request.requestId,
      });
      announceOrder(context, locked);
      return true;
    },
  );
  if (!kept) {
    await withdrawRequest(request.taskId, request.requestId, call.userId);
  }
}

/** Takes an order back from approval, to change it or let it go. */
export async function withdrawOrder(call: OrderCall): Promise<void> {
  const { result: before } = await onOrder(
    call,
    "order_withdraw",
    async (order, lines, context) => {
      assertAllowed("withdraw", order, lines);
      await leaveApproval(context, order, call.userId, "approval_withdrawn");
      return {
        taskId: order.approvalTaskId,
        requestId: order.approvalRequestId,
      };
    },
  );
  await withdrawRequest(before.taskId, before.requestId, call.userId);
}

/** Approvals that ended without the order hearing of it (a restart). */
export async function staleApprovals(before: Date) {
  return db
    .select({
      id: purchaseOrderTable.id,
      workspaceId: purchaseOrderTable.workspaceId,
      requestId: purchaseOrderTable.approvalRequestId,
      outcome: taskApprovalRequestTable.status,
    })
    .from(purchaseOrderTable)
    .leftJoin(
      taskApprovalRequestTable,
      eq(taskApprovalRequestTable.id, purchaseOrderTable.approvalRequestId),
    )
    .where(
      and(
        eq(purchaseOrderTable.status, "in_approval"),
        lt(purchaseOrderTable.updatedAt, before),
      ),
    )
    .limit(200);
}

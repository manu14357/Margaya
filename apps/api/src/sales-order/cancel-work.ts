import { and, eq, inArray, isNull } from "drizzle-orm";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  columnTable,
  projectTable,
  salesOrderLineTable,
  salesOrderWorkTable,
  taskTable,
  type WorkOrderStatus,
  workOrderTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { isProductionAppOn } from "../production/platform";
import { landingColumns } from "../task/landing";
import { moveRecordCard } from "../task/move-card";
import type { PostingContext, PostingProblem } from "../utils/posting";
import { probeProjectPermission } from "../utils/project-permission-probe";
import { cancelProblems } from "../work-order/checks";
import { canCancelOrder, cancelLockedOrder } from "../work-order/lifecycle";
import { lockWorkOrder } from "../work-order/service";

// Cancelling a sales order together with the work made for it: the tasks
// and work orders the person picks are cancelled in the same transaction.
// Each pick needs its own right in its own project (work_order:cancel for a
// work order, task:update for a plain task); someone who can't see the
// project gets 404. A work order is cancelled the way its own Cancel does
// it, a plain task goes to its project's first cancelled column.

export const WORK_NOT_FOUND = "Linked work not found";

type LinkedWork = {
  id: string;
  taskId: string;
  title: string;
  projectId: string;
  group: string | null;
  workOrderId: string | null;
  workOrderNumber: string | null;
  workOrderStatus: string | null;
};

/** The order's linked work, or only `ids` of it; tasks in the trash left out. */
export async function linkedWork(
  executor: Executor,
  orderId: string,
  ids?: readonly string[],
): Promise<LinkedWork[]> {
  if (ids && ids.length === 0) return [];
  return executor
    .select({
      id: salesOrderWorkTable.id,
      taskId: taskTable.id,
      title: taskTable.title,
      projectId: taskTable.projectId,
      group: columnTable.group,
      workOrderId: workOrderTable.id,
      workOrderNumber: workOrderTable.number,
      workOrderStatus: workOrderTable.status,
    })
    .from(salesOrderWorkTable)
    .innerJoin(
      salesOrderLineTable,
      eq(salesOrderLineTable.id, salesOrderWorkTable.lineId),
    )
    .innerJoin(taskTable, eq(taskTable.id, salesOrderWorkTable.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .leftJoin(columnTable, eq(columnTable.id, taskTable.columnId))
    .leftJoin(
      workOrderTable,
      eq(workOrderTable.id, salesOrderWorkTable.workOrderId),
    )
    .where(
      and(
        eq(salesOrderLineTable.orderId, orderId),
        isNull(taskTable.deletedAt),
        isNull(projectTable.deletedAt),
        ids ? inArray(salesOrderWorkTable.id, [...ids]) : undefined,
      ),
    );
}

const isOpen = (pick: LinkedWork) =>
  pick.workOrderStatus
    ? canCancelOrder({ status: pick.workOrderStatus as WorkOrderStatus })
    : pick.group !== "completed" && pick.group !== "cancelled";

const labelOf = (pick: LinkedWork) => pick.workOrderNumber ?? pick.title;

/**
 * Checks the caller may cancel each picked piece of work, in its own project
 * and with its own right, before anything is written. Unknown or hidden
 * work answers 404, work without the right 403.
 */
export async function authorizeCancelWork(
  c: Context,
  orderId: string,
  ids: readonly string[],
): Promise<string[]> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  const picks = await linkedWork(db, orderId, unique);
  if (picks.length !== unique.length) {
    throw new HTTPException(404, { message: WORK_NOT_FOUND });
  }
  const workspaceId = c.get("workspaceId") as string;
  const production = picks.some((pick) => pick.workOrderId)
    ? await isProductionAppOn(workspaceId)
    : false;
  for (const pick of picks) {
    const needs: Record<string, string[]> = pick.workOrderId
      ? { work_order: ["cancel"] }
      : { task: ["update"] };
    const answer = await probeProjectPermission(c, pick.projectId, needs);
    if (answer === "hidden") {
      throw new HTTPException(404, { message: WORK_NOT_FOUND });
    }
    if (answer === "forbidden" || (pick.workOrderId && !production)) {
      throw new HTTPException(403, {
        message: pick.workOrderId
          ? `You may not cancel work order ${labelOf(pick)}`
          : `You may not cancel the task ${labelOf(pick)}`,
      });
    }
  }
  return unique;
}

/** A picked plain task's cancelled column, or null when its project has none. */
async function cancelledColumn(executor: Executor, projectId: string) {
  const columns = await landingColumns(executor, projectId);
  return (
    columns.find(
      (column) => column.group === "cancelled" && !column.requiresApproval,
    ) ?? null
  );
}

export type CancelPlan = {
  /** What the picked work asks: its own warnings, and refusals. */
  problems: PostingProblem[];
  run: (userId: string, reason: string | null) => Promise<void>;
};

/**
 * Locks and checks the picked work inside the order's transaction: what it
 * would ask, and how to cancel it once the order's own checks passed.
 * Work done or cancelled meanwhile is skipped.
 */
export async function planCancelWork(
  context: PostingContext,
  input: { workspaceId: string; orderId: string; ids: readonly string[] },
): Promise<CancelPlan> {
  const { tx } = context;
  const picks = (await linkedWork(tx, input.orderId, input.ids)).filter(isOpen);
  const problems: PostingProblem[] = [];
  const steps: ((userId: string, reason: string | null) => Promise<void>)[] =
    [];
  for (const pick of picks) {
    if (pick.workOrderId) {
      const order = await lockWorkOrder(
        context,
        input.workspaceId,
        pick.workOrderId,
      );
      if (!canCancelOrder(order)) continue;
      // Named, since the order's dialog asks about several at once.
      const own = (await cancelProblems(tx, order)).map((problem) => ({
        ...problem,
        values: { ...problem.values, order: order.number },
      }));
      problems.push(...own);
      steps.push((userId, reason) =>
        cancelLockedOrder(context, order, {
          userId,
          reason,
          acknowledged: own,
        }),
      );
      continue;
    }
    const column = await cancelledColumn(tx, pick.projectId);
    if (!column) {
      problems.push({
        code: "task_without_cancelled_column",
        severity: "block",
        message: `The task ${pick.title} can't be cancelled: its project has no cancelled column.`,
        values: { task: pick.title },
        target: { type: "task", id: pick.taskId },
      });
      continue;
    }
    steps.push((userId) =>
      moveRecordCard(context, {
        taskId: pick.taskId,
        projectId: pick.projectId,
        userId,
        column,
        stayInGroup: false,
      }),
    );
  }
  return {
    problems,
    run: async (userId, reason) => {
      for (const step of steps) await step(userId, reason);
    },
  };
}

import { addDecimal, compareDecimal } from "@margaya/apps";
import { and, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { workOrderOperationTable } from "../database/schema";
import {
  reopenLastOperations,
  reportQuantity,
  stopOrderWork,
  withWarnings,
} from "../production-floor/operations";
import {
  goodWithRework,
  lastOperations,
  subtract,
} from "../production-floor/progress";
import { loadOrderOperations } from "../production-floor/reports";
import { stopReasonText } from "../production-floor/stops";
import {
  assertPreflight,
  canTransition,
  type PostingContext,
  type PostingProblem,
  preflightResult,
} from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import {
  freezeEstimate,
  settleOnClose,
  writeOffOnCancel,
} from "../work-order-cost/ledger";
import { prepareRelease, receiveOutput } from "../work-order-material/service";
import { acknowledgeInHistory, type OrderCall, onOrder } from "./action";
import {
  cancelProblems,
  closeProblems,
  completeProblems,
  releaseProblems,
} from "./checks";
import type { CheckedAction } from "./schema";
import {
  changeWorkOrderStatus,
  loadWorkOrder,
  statusConflict,
  type WorkOrderRow,
} from "./service";
import { resumeStatus, type WorkOrderAction, workOrderMachine } from "./status";

// The buttons of a work order. Each one runs every check in one go, then
// does its work and moves the status, all in one transaction.

type Acknowledged = { acknowledgedWarnings?: string[] };

function assertAllowed(action: WorkOrderAction, order: WorkOrderRow) {
  if (!canTransition(workOrderMachine, order.status, action)) {
    throw statusConflict(order, action);
  }
}

/** What the action would be asked about; nothing is written. */
export async function checkOrder(
  call: Pick<OrderCall, "workspaceId" | "orderId">,
  input: { action: CheckedAction; quantity?: string },
): Promise<{ problems: PostingProblem[] }> {
  const order = await loadWorkOrder(db, call.workspaceId, call.orderId);
  assertAllowed(input.action, order);
  switch (input.action) {
    case "release":
      return preflightResult((await releaseProblems(db, order)).problems);
    case "complete":
      return preflightResult(
        await completeProblems(
          db,
          {
            ...order,
            completedQuantity: addDecimal(
              order.completedQuantity,
              input.quantity ?? "0",
            ),
          },
          {},
        ),
      );
    case "close":
      return preflightResult(await closeProblems(db, order));
    case "cancel":
      return preflightResult(await cancelProblems(db, order));
  }
}

export function releaseOrder(call: OrderCall & Acknowledged): Promise<null> {
  return onOrder(call, "order_release", async (order, context) => {
    assertAllowed("release", order);
    const { tx } = context;
    const { problems, versions } = await releaseProblems(tx, order);
    const { acknowledged } = assertPreflight(
      problems,
      call.acknowledgedWarnings,
    );
    for (const { operationId, versionId } of versions) {
      await tx
        .update(workOrderOperationTable)
        .set({ instructionVersionId: versionId })
        .where(
          and(
            eq(workOrderOperationTable.id, operationId),
            eq(workOrderOperationTable.workOrderId, order.id),
          ),
        );
    }
    await prepareRelease(context, order, call.userId);
    await freezeEstimate(context, order);
    await changeWorkOrderStatus(context, {
      order,
      to: "released",
      userId: call.userId,
    });
    await acknowledgeInHistory(context, order, call.userId, acknowledged);
    return null;
  });
}

type Released = {
  orderId: string;
  number: string | null;
  released: boolean;
  problems: PostingProblem[];
  error: string | null;
};

/**
 * Releases each order on its own, in the order given: one that can't be
 * released says why and holds nobody up.
 */
export async function releaseOrders(
  call: Omit<OrderCall, "orderId"> & Acknowledged,
  found: readonly {
    id: string;
    number: string | null;
    /** Why the caller may not release this one. */
    refused: string | null;
  }[],
): Promise<Released[]> {
  const results: Released[] = [];
  for (const { id, number, refused } of found) {
    const result = { orderId: id, number, problems: [], error: refused };
    if (refused) {
      results.push({ ...result, released: false });
      continue;
    }
    try {
      await releaseOrder({ ...call, orderId: id });
      results.push({ ...result, released: true });
    } catch (error) {
      if (!(error instanceof HTTPException) || error.status >= 500) throw error;
      const body = (await error.res
        ?.clone()
        .json()
        .catch(() => null)) as { problems?: PostingProblem[] } | null;
      const problems = body?.problems ?? [];
      results.push({
        ...result,
        released: false,
        problems,
        // The problems already say it, and warnings can still be accepted.
        error: problems.length > 0 ? null : error.message,
      });
    }
  }
  return results;
}

export function pauseOrder(
  call: OrderCall & { reasonId?: string | null; note?: string | null },
): Promise<null> {
  return onOrder(call, "order_pause", async (order, context) => {
    assertAllowed("pause", order);
    const why = await stopReasonText(context.tx, call.workspaceId, call);
    await stopOrderWork(context, {
      order,
      userId: call.userId,
      to: "paused",
      reason: { reasonId: call.reasonId, note: call.note },
    });
    await changeWorkOrderStatus(context, {
      order,
      to: "paused",
      userId: call.userId,
      reason: why,
    });
    return null;
  });
}

export function resumeOrder(call: OrderCall): Promise<null> {
  return onOrder(call, "order_resume", async (order, context) => {
    assertAllowed("resume", order);
    await changeWorkOrderStatus(context, {
      order,
      to: resumeStatus(order),
      userId: call.userId,
    });
    return null;
  });
}

/**
 * Reports `quantity` finished pieces: at the operations they leave from, and
 * at every open one before them what it is short of. Pieces that came out
 * went through all of them, so nobody has to report each operation first.
 */
async function reportFinished(
  context: PostingContext,
  order: WorkOrderRow,
  input: { userId: string; quantity: string } & Acknowledged,
) {
  const { tx } = context;
  const { operations, links } = await loadOrderOperations(tx, order.id);
  const last = new Set(lastOperations(operations, links).map(({ id }) => id));
  const made = addDecimal(order.completedQuantity, input.quantity);
  for (const operation of operations) {
    const open =
      operation.status !== "done" && operation.status !== "cancelled";
    const quantity = last.has(operation.id)
      ? input.quantity
      : open && !operation.reworkOfId
        ? subtract(made, goodWithRework(operations, operation))
        : "0";
    if (compareDecimal(quantity, "0") <= 0) continue;
    // The whole order is finished in one go: no operation waits for another.
    await tx
      .update(workOrderOperationTable)
      .set({ status: "ready" })
      .where(
        and(
          eq(workOrderOperationTable.id, operation.id),
          eq(workOrderOperationTable.status, "waiting"),
        ),
      );
    await reportQuantity(context, {
      workspaceId: order.workspaceId,
      userId: input.userId,
      operationId: operation.id,
      kind: "good",
      quantity,
      acknowledgedWarnings: input.acknowledgedWarnings,
      keepOpen: true,
      forOthers: true,
    });
  }
  return loadWorkOrder(context.tx, order.workspaceId, order.id);
}

/**
 * Finishes the order: reports the pieces when asked to, closes what is still
 * open at its operations and receives what was made and not received yet.
 */
export function completeOrder(
  call: OrderCall &
    Acknowledged & {
      quantity?: string;
      shortReason?: string | null;
      /** The route checked work_order:update. */
      overrideReason?: string | null;
    },
): Promise<null> {
  const { userId, acknowledgedWarnings } = call;
  return onOrder(call, "order_complete", async (locked, context) => {
    assertAllowed("complete", locked);
    const { tx } = context;
    const order =
      call.quantity && compareDecimal(call.quantity, "0") > 0
        ? await reportFinished(context, locked, {
            userId,
            quantity: call.quantity,
            acknowledgedWarnings,
          })
        : locked;
    const { acknowledged } = assertPreflight(
      await completeProblems(tx, order, call),
      acknowledgedWarnings,
    );
    await stopOrderWork(context, { order, userId, to: "done" });
    await withWarnings(acknowledged, async () =>
      receiveOutput(context, {
        order,
        userId,
        postingDate: await workspaceToday(order.workspaceId, tx),
        acknowledgedWarnings,
      }),
    );
    await changeWorkOrderStatus(context, {
      order: await loadWorkOrder(tx, order.workspaceId, order.id),
      to: "completed",
      userId,
      reason: call.overrideReason ?? call.shortReason,
    });
    await acknowledgeInHistory(context, order, userId, acknowledged);
    return null;
  });
}

/** Opens a completed order again. Goods that were received stay received. */
export function reopenOrder(call: OrderCall): Promise<null> {
  return onOrder(call, "order_reopen", async (order, context) => {
    assertAllowed("reopen", order);
    const next = await changeWorkOrderStatus(context, {
      order,
      to: "in_progress",
      userId: call.userId,
    });
    await reopenLastOperations(context, { order: next, userId: call.userId });
    return null;
  });
}

/** Closes a completed order for good; what is left of its cost is settled. */
export function closeOrder(call: OrderCall & Acknowledged): Promise<null> {
  return onOrder(call, "order_close", async (order, context) => {
    assertAllowed("close", order);
    const { tx } = context;
    const { acknowledged } = assertPreflight(
      await closeProblems(tx, order),
      call.acknowledgedWarnings,
    );
    await settleOnClose(context, {
      order,
      userId: call.userId,
      entryDate: await workspaceToday(order.workspaceId, tx),
    });
    await changeWorkOrderStatus(context, {
      order,
      to: "closed",
      userId: call.userId,
    });
    await acknowledgeInHistory(context, order, call.userId, acknowledged);
    return null;
  });
}

/** Stops an order for good; what it has cost is written off. */
export function cancelOrder(
  call: OrderCall & Acknowledged & { reason?: string | null },
): Promise<null> {
  return onOrder(call, "order_cancel", async (order, context) => {
    assertAllowed("cancel", order);
    const { acknowledged } = assertPreflight(
      await cancelProblems(context.tx, order),
      call.acknowledgedWarnings,
    );
    await cancelLockedOrder(context, order, {
      userId: call.userId,
      reason: call.reason,
      acknowledged,
    });
    return null;
  });
}

/** Whether the order may still be cancelled. */
export const canCancelOrder = (order: Pick<WorkOrderRow, "status">) =>
  canTransition(workOrderMachine, order.status, "cancel");

/**
 * The cancelling itself, inside a posting that locked the order and asked
 * about its warnings already: also used when a sales order is cancelled
 * together with the work made for it.
 */
export async function cancelLockedOrder(
  context: PostingContext,
  order: WorkOrderRow,
  input: {
    userId: string;
    reason?: string | null;
    acknowledged: PostingProblem[];
  },
): Promise<void> {
  assertAllowed("cancel", order);
  await stopOrderWork(context, {
    order,
    userId: input.userId,
    to: "cancelled",
  });
  await writeOffOnCancel(context, {
    order,
    userId: input.userId,
    entryDate: await workspaceToday(order.workspaceId, context.tx),
  });
  await changeWorkOrderStatus(context, {
    order,
    to: "cancelled",
    userId: input.userId,
    reason: input.reason,
  });
  await acknowledgeInHistory(context, order, input.userId, input.acknowledged);
}

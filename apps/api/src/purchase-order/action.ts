import { HTTPException } from "hono/http-exception";
import { publishEvent } from "../events";
import { PURCHASE_ORDER_RECORD_TYPE } from "../purchasing/types";
import {
  acknowledgementChanges,
  type PostingContext,
  type PostingProblem,
  STATUS_CONFLICT_CODE,
  type Transaction,
  withSafePosting,
} from "../utils/posting";
import { assertReadAt } from "../utils/read-at";
import {
  loadOrderLines,
  lockPurchaseOrder,
  type OrderLineRow,
  type OrderRow,
  orderHistory,
} from "./core";
import {
  allowedOrderActions,
  type OrderAction,
  type ReceivedLine,
  stateAllows,
} from "./status";
import { ORDER_NOT_FOUND } from "./types";

// Every change of one order runs through `onOrder`: one transaction, the
// order's row locked first, its state read under that lock. Of two people
// doing the same thing at once one wins and the other gets a 409.

export type OrderCall = {
  workspaceId: string;
  userId: string;
  orderId: string;
  idempotencyKey?: string | null;
  /** The order's updatedAt when the caller read it. */
  readAt?: string;
};

/** 409 (STATUS_CONFLICT) unless the order's state allows `action`. */
export function assertAllowed(
  action: OrderAction,
  order: Pick<OrderRow, "status" | "amending" | "revision">,
  lines: readonly ReceivedLine[],
): void {
  if (stateAllows(action, order, lines)) return;
  const message = order.amending
    ? "The order is being changed. Finish or drop the change first."
    : `The order is ${order.status.replaceAll("_", " ")}, so this isn't possible now.`;
  throw new HTTPException(409, {
    message,
    res: new Response(
      JSON.stringify({
        code: STATUS_CONFLICT_CODE,
        message,
        status: order.status,
        action,
        allowedActions: allowedOrderActions(order, lines, () => true),
      }),
      { status: 409, headers: { "Content-Type": "application/json" } },
    ),
  });
}

export async function onOrder<Result>(
  call: Omit<OrderCall, "userId"> & { userId: string | null },
  scope: string,
  run: (
    order: OrderRow,
    lines: OrderLineRow[],
    context: PostingContext,
  ) => Promise<Result>,
): Promise<{ result: Result; replayed: boolean }> {
  return withSafePosting(
    {
      workspaceId: call.workspaceId,
      userId: call.userId,
      scope: `purchasing.${scope}`,
      recordType: PURCHASE_ORDER_RECORD_TYPE,
      recordId: call.orderId,
      idempotencyKey: call.idempotencyKey,
      lock: (tx) => lockPurchaseOrder(tx, call.workspaceId, call.orderId),
      notFoundMessage: ORDER_NOT_FOUND,
    },
    async (order, context) => {
      assertReadAt(order, call.readAt);
      return run(order, await loadOrderLines(context.tx, order.id), context);
    },
  );
}

/** Keeps the warnings somebody accepted in the order's history. */
export async function acknowledgeInHistory(
  tx: Transaction,
  order: OrderRow,
  userId: string | null,
  acknowledged: PostingProblem[],
) {
  if (acknowledged.length === 0) return;
  await orderHistory(
    tx,
    order,
    "warnings_acknowledged",
    userId,
    acknowledgementChanges(acknowledged),
  );
}

type OrderEvent =
  | "purchase_order.created"
  | "purchase_order.confirmed"
  | "purchase_order.status_changed"
  | "purchase_order.sent"
  | "purchase_order.deleted";

/** After the commit: ids, the number and statuses, never an amount. */
export function publishOrderEvent(
  context: Pick<PostingContext, "afterCommit">,
  event: OrderEvent,
  order: Pick<OrderRow, "id" | "workspaceId" | "number" | "projectId">,
  userId: string | null,
  extra: Record<string, unknown> = {},
) {
  context.afterCommit(() =>
    publishEvent(event, {
      workspaceId: order.workspaceId,
      purchaseOrderId: order.id,
      number: order.number,
      projectId: order.projectId,
      userId,
      ...extra,
    }),
  );
}

export function publishStatusChange(
  context: Pick<PostingContext, "afterCommit">,
  before: Pick<OrderRow, "status">,
  after: OrderRow,
  userId: string | null,
) {
  if (before.status === after.status) return;
  publishOrderEvent(context, "purchase_order.status_changed", after, userId, {
    from: before.status,
    to: after.status,
  });
}

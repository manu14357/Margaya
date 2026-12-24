import { eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { customerTable } from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { publishSalesEvent } from "../sales/platform";
import {
  SALES_EVENTS,
  SALES_ORDER_RECORD_TYPE,
  type SalesEvent,
  type SalesEventName,
} from "../sales/types";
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
  lockOrderRow,
  needsApprovalAgain,
  type OrderLineRow,
  type OrderRow,
  orderHistory,
} from "./core";
import { allowedOrderActions, type OrderAction, stateAllows } from "./status";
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
export async function assertAllowed(
  executor: Executor,
  action: OrderAction,
  order: OrderRow,
  lines: readonly OrderLineRow[],
): Promise<void> {
  const state = {
    status: order.status,
    needsApproval: await needsApprovalAgain(executor, order, lines),
  };
  if (stateAllows(action, state, lines)) return;
  const message = state.needsApproval
    ? "The order costs more than was approved. Ask for approval again, or close the new lines short."
    : `The order is ${order.status.replaceAll("_", " ")}, so this isn't possible now.`;
  throw new HTTPException(409, {
    message,
    res: new Response(
      JSON.stringify({
        code: STATUS_CONFLICT_CODE,
        message,
        status: order.status,
        action,
        allowedActions: allowedOrderActions(state, lines, () => true),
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
      scope: `sales.${scope}`,
      recordType: SALES_ORDER_RECORD_TYPE,
      recordId: call.orderId,
      idempotencyKey: call.idempotencyKey,
      lock: (tx) => lockOrderRow(tx, call.workspaceId, call.orderId),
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
  order: Pick<OrderRow, "id" | "workspaceId">,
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

/** After the commit: the number, statuses and customer, never an amount. */
export function tellOrder(
  context: Pick<PostingContext, "afterCommit">,
  name: SalesEventName,
  order: Pick<
    OrderRow,
    "id" | "workspaceId" | "number" | "status" | "customerId"
  >,
  userId: string | null,
  changes?: SalesEvent["changes"],
) {
  context.afterCommit(async () => {
    const [customer] = await db
      .select({
        id: customerTable.id,
        number: customerTable.number,
        name: customerTable.name,
      })
      .from(customerTable)
      .where(eq(customerTable.id, order.customerId));
    if (!customer) return;
    await publishSalesEvent(name, {
      workspaceId: order.workspaceId,
      userId,
      record: {
        type: SALES_ORDER_RECORD_TYPE,
        id: order.id,
        number: order.number,
        status: order.status,
      },
      customer,
      ...(changes ? { changes } : {}),
    });
  });
}

/** Says a status change once, whatever caused it. */
export function publishStatusChange(
  context: Pick<PostingContext, "afterCommit">,
  before: Pick<OrderRow, "status" | "confirmedAt">,
  after: OrderRow,
  userId: string | null,
) {
  if (before.status === after.status) return;
  tellOrder(
    context,
    !before.confirmedAt && after.confirmedAt
      ? SALES_EVENTS.orderConfirmed
      : SALES_EVENTS.orderStatusChanged,
    after,
    userId,
    { status: { old: before.status, new: after.status } },
  );
}

import { roundDecimal } from "@margaya/apps";
import { createId } from "@paralleldrive/cuid2";
import { and, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { assertOpen } from "../costing/ledger";
import { getCostingSettings } from "../costing/settings";
import { workOrderCostTable } from "../database/schema";
import { recordEvent } from "../production/platform";
import { WORK_ORDER_RECORD_TYPE } from "../production/types";
import { type PostingContext, withSafePosting } from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import {
  lockWorkOrder,
  WORK_ORDER_NOT_FOUND,
  type WorkOrderRow,
} from "../work-order/service";
import { AMOUNT_SCALE } from "./amounts";
import { postMaterialCost, postTimeCost, reverseCosts } from "./ledger";
import { orderCurrency } from "./rates";
import { announceCosts, insertCosts, isStanding } from "./rows";
import { unpricedMaterial, unpricedTime } from "./summary";

// What people do to an order's costs themselves: add one the order can't
// know of (a subcontractor, a tool), take it off again, and price what had no
// rate or cost when it happened.

type Call = {
  workspaceId: string;
  orderId: string;
  userId: string;
  idempotencyKey?: string | null;
};

const COST_NOT_FOUND = "Cost not found on this order";

async function onOrder<Result>(
  call: Call,
  scope: string,
  run: (order: WorkOrderRow, context: PostingContext) => Promise<Result>,
): Promise<Result> {
  const { result } = await withSafePosting(
    {
      workspaceId: call.workspaceId,
      userId: call.userId,
      scope: `production.${scope}`,
      recordType: WORK_ORDER_RECORD_TYPE,
      recordId: call.orderId,
      idempotencyKey: call.idempotencyKey,
      lock: async (tx) =>
        lockWorkOrder(
          { tx, afterCommit: () => undefined },
          call.workspaceId,
          call.orderId,
        ),
      notFoundMessage: WORK_ORDER_NOT_FOUND,
    },
    run,
  );
  return result;
}

/** A settled order takes no new cost; its figures are final. */
function assertUnsettled(order: WorkOrderRow) {
  if (order.status !== "closed" && order.status !== "cancelled") return;
  throw new HTTPException(409, {
    message: `${order.number} is ${order.status}; its costs are settled.`,
  });
}

/** History says that a cost changed, never how much. */
const history = (
  { tx }: PostingContext,
  order: WorkOrderRow,
  userId: string,
  action: string,
) =>
  recordEvent(tx, {
    workspaceId: order.workspaceId,
    recordType: WORK_ORDER_RECORD_TYPE,
    recordId: order.id,
    action,
    actorId: userId,
  });

export async function addManualCost(
  call: Call & { amount: string; entryDate?: string; note: string },
): Promise<{ id: string }> {
  return onOrder(call, "cost_add", async (order, context) => {
    assertUnsettled(order);
    const { tx } = context;
    const entryDate =
      call.entryDate ?? (await workspaceToday(order.workspaceId, tx));
    const { lockDate } = await getCostingSettings(order.workspaceId, tx);
    assertOpen(entryDate, lockDate);
    const id = createId();
    await insertCosts(tx, order, await orderCurrency(tx, order), [
      {
        kind: "other",
        entryDate,
        amount: roundDecimal(call.amount, AMOUNT_SCALE),
        sourceType: "manual",
        sourceId: id,
        note: call.note,
        createdBy: call.userId,
      },
    ]);
    await history(context, order, call.userId, "cost_added");
    announceCosts(context, [order]);
    return { id };
  });
}

export async function removeManualCost(
  call: Call & { costId: string },
): Promise<void> {
  await onOrder(call, "cost_remove", async (order, context) => {
    assertUnsettled(order);
    const { tx } = context;
    const [row] = await tx
      .select({ entryDate: workOrderCostTable.entryDate })
      .from(workOrderCostTable)
      .where(
        and(
          eq(workOrderCostTable.sourceId, call.costId),
          eq(workOrderCostTable.workOrderId, order.id),
          eq(workOrderCostTable.sourceType, "manual"),
          isStanding(tx),
        ),
      )
      .limit(1);
    if (!row) throw new HTTPException(404, { message: COST_NOT_FOUND });
    const { lockDate } = await getCostingSettings(order.workspaceId, tx);
    assertOpen(row.entryDate, lockDate);
    await reverseCosts(context, {
      workspaceId: order.workspaceId,
      userId: call.userId,
      sourceType: "manual",
      sourceIds: [call.costId],
    });
    await history(context, order, call.userId, "cost_removed");
  });
}

/**
 * Prices time and material that had no rate or cost when it was booked: time
 * at the rate of its own day, material at the item's cost now. What is priced
 * already is never touched.
 */
export async function priceMissing(call: Call): Promise<void> {
  await onOrder(call, "cost_price", async (order, context) => {
    const { tx } = context;
    for (const { id } of await unpricedTime(tx, order.id)) {
      await postTimeCost(context, {
        workspaceId: order.workspaceId,
        timeEntryId: id,
        userId: call.userId,
      });
    }
    const today = await workspaceToday(order.workspaceId, tx);
    for (const line of await unpricedMaterial(tx, order)) {
      await postMaterialCost(context, {
        order,
        userId: call.userId,
        entryDate: line.postingDate ?? today,
        lines: [line],
      });
    }
    announceCosts(context, [order]);
  });
}

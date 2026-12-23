import { hideStock } from "../inventory/hidden-stock";
import { recordEvent } from "../production/platform";
import { WORK_ORDER_RECORD_TYPE } from "../production/types";
import {
  acknowledgementChanges,
  type PostingContext,
  type PostingProblem,
  withSafePosting,
} from "../utils/posting";
import { lockWorkOrder, type WorkOrderRow } from "./service";

// Every change of one order runs through `onOrder`: one transaction, the
// order's row locked first, its state read under that lock. Of two people
// doing the same thing at once one wins and the other gets a 409.

export type OrderCall = {
  workspaceId: string;
  userId: string;
  orderId: string;
  idempotencyKey?: string | null;
};

export async function onOrder<Result>(
  call: OrderCall,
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
      lock: async () => ({}),
    },
    async (_, context) =>
      run(
        await lockWorkOrder(context, call.workspaceId, call.orderId),
        context,
      ),
  );
  return result;
}

/** One line in the order's history. */
export function orderHistory(
  { tx }: Pick<PostingContext, "tx">,
  order: Pick<WorkOrderRow, "id" | "workspaceId">,
  userId: string | null,
  action: string,
  changes: Record<string, unknown>,
) {
  return recordEvent(tx, {
    workspaceId: order.workspaceId,
    recordType: WORK_ORDER_RECORD_TYPE,
    recordId: order.id,
    action,
    actorId: userId,
    changes,
  });
}

/**
 * Keeps the warnings somebody accepted in the order's history. Everyone who
 * sees the order reads it, so it never says how much stock there was.
 */
export async function acknowledgeInHistory(
  context: Pick<PostingContext, "tx">,
  order: Pick<WorkOrderRow, "id" | "workspaceId">,
  userId: string | null,
  acknowledged: PostingProblem[],
) {
  if (acknowledged.length === 0) return;
  await orderHistory(
    context,
    order,
    userId,
    "warnings_acknowledged",
    acknowledgementChanges(hideStock(acknowledged)),
  );
}

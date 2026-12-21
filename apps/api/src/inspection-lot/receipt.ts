import { and, eq } from "drizzle-orm";
import { purchaseOrderTable } from "../database/schema";
import { type PlanRow, receiptPlansFor } from "../inspection-plan/service";
import type { Executor } from "../inventory/catalog";
import {
  type DocumentRow,
  effectiveQuantity,
  type LineRow,
} from "../inventory-document/lines";
import { isQualityAppOn } from "../quality/platform";
import type { PostingContext } from "../utils/posting";
import { cancelLotsOf, openLot } from "./service";

// Goods in: a posted receipt line whose item (or supplier) has an active
// receipt plan waits in the inspection location like any inspected line,
// and gets an inspection lot. The lot's decision then settles the line
// (inventory-document/inspection.ts settleLotLine).

/** Receipts a plan inspects: bought or booked in by hand, not opening stock. */
function planned(document: DocumentRow) {
  return (
    document.kind === "receipt" &&
    Boolean(document.siteId) &&
    document.purpose !== "opening_stock" &&
    (document.sourceType === null || document.sourceType === "purchase_order")
  );
}

async function supplierOf(executor: Executor, document: DocumentRow) {
  if (document.sourceType !== "purchase_order" || !document.sourceId) {
    return null;
  }
  const [order] = await executor
    .select({ supplierId: purchaseOrderTable.supplierId })
    .from(purchaseOrderTable)
    .where(
      and(
        eq(purchaseOrderTable.id, document.sourceId),
        eq(purchaseOrderTable.workspaceId, document.workspaceId),
      ),
    )
    .limit(1);
  return order?.supplierId ?? null;
}

/** The receipt plan of each item on the receipt, and its supplier. */
export async function receiptPlans(
  executor: Executor,
  document: DocumentRow,
  itemIds: readonly string[],
): Promise<{ supplierId: string | null; plans: Map<string, PlanRow> }> {
  const none = { supplierId: null, plans: new Map<string, PlanRow>() };
  if (!planned(document) || itemIds.length === 0) return none;
  if (!(await isQualityAppOn(document.workspaceId))) return none;
  const supplierId = await supplierOf(executor, document);
  return {
    supplierId,
    plans: await receiptPlansFor(
      executor,
      document.workspaceId,
      itemIds,
      supplierId,
    ),
  };
}

/** Items of the receipt that a plan inspects on arrival. */
export async function plannedItemIds(
  executor: Executor,
  document: DocumentRow,
  itemIds: readonly string[],
): Promise<Set<string>> {
  const { plans } = await receiptPlans(executor, document, itemIds);
  return new Set(plans.keys());
}

/**
 * After a receipt posted: one lot per waiting line whose item has a plan.
 * Runs in the posting's transaction, so a lot exists exactly when the line
 * waits; posting again finds the lot it has.
 */
export async function openReceiptLots(
  context: PostingContext,
  document: DocumentRow,
  lines: readonly LineRow[],
  userId: string | null,
) {
  const waiting = lines.filter(
    (line) => line.inspection === "pending" && line.itemId,
  );
  if (waiting.length === 0) return;
  const { supplierId, plans } = await receiptPlans(
    context.tx,
    document,
    waiting.flatMap((line) => line.itemId ?? []),
  );
  for (const line of waiting) {
    const plan = plans.get(line.itemId ?? "");
    if (!plan) continue;
    await openLot(context, {
      workspaceId: document.workspaceId,
      userId,
      plan,
      source: "receipt",
      itemId: line.itemId,
      supplierId,
      lotSize: effectiveQuantity(line),
      reference: document.number,
      receiptLineId: line.id,
      documentId: document.id,
    });
  }
}

/** A voided receipt closes the lots still open on it. */
export async function cancelReceiptLots(
  context: PostingContext,
  document: DocumentRow,
  userId: string | null,
) {
  if (document.kind !== "receipt") return;
  await cancelLotsOf(
    context,
    { documentId: document.id },
    userId,
    `${document.number} was voided`,
  );
}

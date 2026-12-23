import { compareDecimal, divideDecimal } from "@margaya/apps";
import { and, eq, inArray } from "drizzle-orm";
import {
  inventoryDocumentLineTable,
  inventoryDocumentTable,
  purchaseOrderLineTable,
  purchaseReceiptPriceTable,
} from "../../database/schema";
import type { Executor } from "../../inventory/catalog";
import type { Transaction } from "../../utils/posting";

// The price each purchase receipt line came in at, kept when the receipt
// posts (purchase-order/receive.ts calls recordReceiptPrices). Bills compare
// their price with it, so a later change of the order's price never moves
// the comparison. Receipts from before this table fall back to the order
// line's price.

/**
 * Keeps the order line's price for every line of a receipt that names one.
 * In the receipt's transaction; a repeat for the same line is ignored.
 */
export async function recordReceiptPrices(
  tx: Transaction,
  input: { workspaceId: string; documentId: string; currency: string },
): Promise<void> {
  const rows = await tx
    .select({
      documentLineId: inventoryDocumentLineTable.id,
      orderLineId: purchaseOrderLineTable.id,
      unitPrice: purchaseOrderLineTable.unitPrice,
      conversionFactor: purchaseOrderLineTable.conversionFactor,
    })
    .from(inventoryDocumentLineTable)
    .innerJoin(
      purchaseOrderLineTable,
      eq(purchaseOrderLineTable.id, inventoryDocumentLineTable.sourceLineId),
    )
    .where(
      and(
        eq(inventoryDocumentLineTable.documentId, input.documentId),
        eq(inventoryDocumentLineTable.workspaceId, input.workspaceId),
      ),
    );
  if (rows.length === 0) return;
  await tx
    .insert(purchaseReceiptPriceTable)
    .values(
      rows.map((row) => ({
        documentLineId: row.documentLineId,
        workspaceId: input.workspaceId,
        documentId: input.documentId,
        orderLineId: row.orderLineId,
        unitPrice: row.unitPrice,
        conversionFactor: row.conversionFactor,
        currency: input.currency,
      })),
    )
    .onConflictDoNothing();
}

export type ReceiptPiece = {
  orderLineId: string;
  documentId: string;
  /** In the order line's purchase unit. */
  quantity: string;
  /** Per purchase unit, null: no price was kept (use the order's). */
  unitPrice: string | null;
};

/**
 * The posted receipt lines of these order lines, with the quantity in the
 * purchase unit and the price they came in at. Voided receipts and lines
 * corrected to nothing are left out.
 */
export async function receiptPieces(
  executor: Executor,
  workspaceId: string,
  orderLineIds: readonly string[],
): Promise<ReceiptPiece[]> {
  if (orderLineIds.length === 0) return [];
  const rows = await executor
    .select({
      orderLineId: inventoryDocumentLineTable.sourceLineId,
      documentId: inventoryDocumentLineTable.documentId,
      quantity: inventoryDocumentLineTable.quantity,
      correctedQuantity: inventoryDocumentLineTable.correctedQuantity,
      lineFactor: purchaseOrderLineTable.conversionFactor,
      unitPrice: purchaseReceiptPriceTable.unitPrice,
      factor: purchaseReceiptPriceTable.conversionFactor,
    })
    .from(inventoryDocumentLineTable)
    .innerJoin(
      inventoryDocumentTable,
      eq(inventoryDocumentTable.id, inventoryDocumentLineTable.documentId),
    )
    .innerJoin(
      purchaseOrderLineTable,
      eq(purchaseOrderLineTable.id, inventoryDocumentLineTable.sourceLineId),
    )
    .leftJoin(
      purchaseReceiptPriceTable,
      eq(
        purchaseReceiptPriceTable.documentLineId,
        inventoryDocumentLineTable.id,
      ),
    )
    .where(
      and(
        eq(inventoryDocumentTable.workspaceId, workspaceId),
        eq(inventoryDocumentTable.kind, "receipt"),
        eq(inventoryDocumentTable.status, "posted"),
        inArray(inventoryDocumentLineTable.sourceLineId, [...orderLineIds]),
      ),
    );
  return rows.flatMap((row) => {
    const pieces = row.correctedQuantity ?? row.quantity;
    if (!row.orderLineId || compareDecimal(pieces, "0") <= 0) return [];
    // Receipt lines count in the item's unit; the order line in its own.
    const factor = row.factor ?? row.lineFactor;
    return [
      {
        orderLineId: row.orderLineId,
        documentId: row.documentId,
        quantity: divideDecimal(pieces, factor),
        unitPrice: row.unitPrice,
      },
    ];
  });
}

import { addDecimal, compareDecimal } from "@margaya/apps";
import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";
import {
  type InventoryDocumentKind,
  inventoryBalanceTable,
  inventoryDocumentLineTable,
  inventoryDocumentTable,
  inventoryLedgerTable,
  inventoryLocationTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { WORK_ORDER_RECORD_TYPE } from "../production/types";
import type { BinStock } from "./allocation";

// What the stock tables say about a work order. Reads only.

export type BinLotStock = BinStock & { lotId: string | null };

/**
 * Stock per item, bin and lot at one site, in bins that count as available.
 * Best first: bins at a work center (staged material), then the fullest. Lots
 * on hold are in it: posting refuses them and says why.
 */
export async function stockByBin(
  executor: Executor,
  input: { workspaceId: string; siteId: string; itemIds: readonly string[] },
): Promise<Map<string, BinLotStock[]>> {
  const found = new Map<string, BinLotStock[]>();
  if (input.itemIds.length === 0) return found;
  const rows = await executor
    .select({
      itemId: inventoryBalanceTable.itemId,
      binId: inventoryBalanceTable.binId,
      lotId: inventoryBalanceTable.lotId,
      onHand: inventoryBalanceTable.onHand,
    })
    .from(inventoryBalanceTable)
    .leftJoin(
      inventoryLocationTable,
      eq(inventoryLocationTable.registerItemId, inventoryBalanceTable.binId),
    )
    .where(
      and(
        eq(inventoryBalanceTable.workspaceId, input.workspaceId),
        eq(inventoryBalanceTable.siteId, input.siteId),
        inArray(inventoryBalanceTable.itemId, [...new Set(input.itemIds)]),
        sql`${inventoryBalanceTable.onHand} > 0`,
        sql`${inventoryLocationTable.nettable} is not false`,
      ),
    )
    .orderBy(
      sql`${inventoryLocationTable.workCenterId} is null`,
      desc(inventoryBalanceTable.onHand),
      asc(inventoryBalanceTable.binKey),
    );
  for (const { itemId, ...row } of rows) {
    const list = found.get(itemId) ?? [];
    list.push({ ...row, onHand: addDecimal(row.onHand, "0") });
    found.set(itemId, list);
  }
  return found;
}

export type OrderMovement = {
  /** The material of an issue, the order of a receipt. */
  sourceLineId: string;
  itemId: string;
  binId: string | null;
  lotId: string | null;
  /** Net, signed as in the ledger: material out is negative. */
  quantity: string;
};

/**
 * What the order's issues or receipts left in the ledger, net of returns,
 * corrections and voids, newest place first.
 */
export async function orderMovements(
  executor: Executor,
  input: {
    workspaceId: string;
    orderId: string;
    kind: Extract<InventoryDocumentKind, "issue" | "receipt">;
    /** Only the documents that name this receipt (a backflush). */
    reference?: string;
  },
): Promise<OrderMovement[]> {
  const rows = await executor
    .select({
      sourceLineId: inventoryDocumentLineTable.sourceLineId,
      itemId: inventoryLedgerTable.itemId,
      binId: inventoryLedgerTable.binId,
      lotId: inventoryLedgerTable.lotId,
      quantity: sql<string>`sum(${inventoryLedgerTable.quantity})::text`,
    })
    .from(inventoryLedgerTable)
    .innerJoin(
      inventoryDocumentLineTable,
      eq(inventoryDocumentLineTable.id, inventoryLedgerTable.documentLineId),
    )
    .innerJoin(
      inventoryDocumentTable,
      eq(inventoryDocumentTable.id, inventoryLedgerTable.documentId),
    )
    .where(
      and(
        eq(inventoryDocumentTable.workspaceId, input.workspaceId),
        eq(inventoryDocumentTable.sourceType, WORK_ORDER_RECORD_TYPE),
        eq(inventoryDocumentTable.sourceId, input.orderId),
        eq(inventoryDocumentTable.kind, input.kind),
        input.reference
          ? eq(inventoryDocumentTable.reference, input.reference)
          : undefined,
      ),
    )
    .groupBy(
      inventoryDocumentLineTable.sourceLineId,
      inventoryLedgerTable.itemId,
      inventoryLedgerTable.binId,
      inventoryLedgerTable.lotId,
    )
    .orderBy(sql`max(${inventoryLedgerTable.entryNumber}) desc`);
  return rows.flatMap((row) =>
    row.sourceLineId && compareDecimal(row.quantity, "0") !== 0
      ? [{ ...row, sourceLineId: row.sourceLineId }]
      : [],
  );
}

/**
 * What a receipt's own backflush took and nobody returned since, per
 * material. Read from the document lines, so it also answers when the
 * Inventory app keeps no ledger.
 */
export async function takenWithReceipt(
  executor: Executor,
  input: { workspaceId: string; orderId: string; receiptNumber: string },
): Promise<Map<string, string>> {
  const rows = await executor
    .select({
      materialId: inventoryDocumentLineTable.sourceLineId,
      quantity: sql<string>`sum(case when ${inventoryDocumentLineTable.direction} = 'in' then -1 else 1 end * coalesce(${inventoryDocumentLineTable.correctedQuantity}, ${inventoryDocumentLineTable.quantity}))::text`,
    })
    .from(inventoryDocumentLineTable)
    .innerJoin(
      inventoryDocumentTable,
      eq(inventoryDocumentTable.id, inventoryDocumentLineTable.documentId),
    )
    .where(
      and(
        eq(inventoryDocumentTable.workspaceId, input.workspaceId),
        eq(inventoryDocumentTable.sourceType, WORK_ORDER_RECORD_TYPE),
        eq(inventoryDocumentTable.sourceId, input.orderId),
        eq(inventoryDocumentTable.kind, "issue"),
        eq(inventoryDocumentTable.reference, input.receiptNumber),
        ne(inventoryDocumentTable.status, "voided"),
      ),
    )
    .groupBy(inventoryDocumentLineTable.sourceLineId);
  return new Map(
    rows.flatMap((row) =>
      row.materialId && compareDecimal(row.quantity, "0") > 0
        ? [[row.materialId, addDecimal(row.quantity, "0")]]
        : [],
    ),
  );
}

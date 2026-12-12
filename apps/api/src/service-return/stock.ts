import { addDecimal, compareDecimal } from "@margaya/apps";
import { and, asc, eq, ne, sql } from "drizzle-orm";
import {
  inventoryDocumentLineTable,
  inventoryDocumentTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { loadLineLots, lotQuantity } from "../inventory-document/line-lots";
import { effectiveQuantity } from "../inventory-document/lines";
import { SERVICE_RETURN_RECORD_TYPE } from "../service/types";

// What a return's stock documents say. The return keeps no stock numbers of
// its own: what still is on hold is what its receipts brought in, less what
// later documents of the same line took.

export type HeldPart = {
  binId: string;
  quantity: string;
  lots: { lotId: string; quantity: string }[];
};

const ofReturn = (returnId: string) =>
  and(
    eq(inventoryDocumentTable.sourceType, SERVICE_RETURN_RECORD_TYPE),
    eq(inventoryDocumentTable.sourceId, returnId),
  );

export async function hasDocuments(
  executor: Executor,
  returnId: string,
): Promise<boolean> {
  const [row] = await executor
    .select({ id: inventoryDocumentTable.id })
    .from(inventoryDocumentTable)
    .where(ofReturn(returnId))
    .limit(1);
  return row !== undefined;
}

/** The standing documents that took a line's goods off hold. */
export async function movedBy(
  executor: Executor,
  returnId: string,
  lineId: string,
): Promise<string[]> {
  const rows = await executor
    .selectDistinct({ number: inventoryDocumentTable.number })
    .from(inventoryDocumentTable)
    .innerJoin(
      inventoryDocumentLineTable,
      eq(inventoryDocumentLineTable.documentId, inventoryDocumentTable.id),
    )
    .where(
      and(
        ofReturn(returnId),
        ne(inventoryDocumentTable.status, "voided"),
        ne(inventoryDocumentTable.kind, "receipt"),
        eq(inventoryDocumentLineTable.sourceLineId, lineId),
        // A line corrected to zero moved nothing in the end.
        sql`coalesce(${inventoryDocumentLineTable.correctedQuantity}, ${inventoryDocumentLineTable.quantity}) > 0`,
      ),
    )
    .orderBy(asc(inventoryDocumentTable.number));
  return rows.map((row) => row.number);
}

export function loadDocuments(executor: Executor, returnId: string) {
  return executor
    .select({
      id: inventoryDocumentTable.id,
      number: inventoryDocumentTable.number,
      kind: inventoryDocumentTable.kind,
      status: inventoryDocumentTable.status,
      postingDate: inventoryDocumentTable.postingDate,
      carrier: inventoryDocumentTable.carrier,
      trackingNumber: inventoryDocumentTable.trackingNumber,
    })
    .from(inventoryDocumentTable)
    .where(ofReturn(returnId))
    .orderBy(
      asc(inventoryDocumentTable.createdAt),
      asc(inventoryDocumentTable.id),
    );
}

/** Per return line: what is on hold in stock, by location and lot. */
export async function heldStock(
  executor: Executor,
  returnId: string,
): Promise<Map<string, HeldPart[]>> {
  const rows = await executor
    .select({
      line: inventoryDocumentLineTable,
      kind: inventoryDocumentTable.kind,
    })
    .from(inventoryDocumentLineTable)
    .innerJoin(
      inventoryDocumentTable,
      eq(inventoryDocumentTable.id, inventoryDocumentLineTable.documentId),
    )
    .where(
      and(ofReturn(returnId), ne(inventoryDocumentTable.status, "voided")),
    );
  const lots = await loadLineLots(
    executor,
    rows.map(({ line }) => line.id),
  );
  // line → location → lot ("" for goods without one) → quantity
  const held = new Map<string, Map<string, Map<string, string>>>();
  for (const { line, kind } of rows) {
    const incoming = kind === "receipt";
    const binId = incoming ? line.toBinId : line.fromBinId;
    // Without a location the line never touched stock.
    if (!binId || !line.sourceLineId) continue;
    const bins = held.get(line.sourceLineId) ?? new Map();
    held.set(line.sourceLineId, bins);
    const byLot: Map<string, string> = bins.get(binId) ?? new Map();
    bins.set(binId, byLot);
    const parts = (lots.get(line.id) ?? []).map((lot) => ({
      lotId: lot.lotId ?? "",
      quantity: lotQuantity(lot),
    }));
    for (const part of parts.length > 0
      ? parts
      : [{ lotId: "", quantity: effectiveQuantity(line) }]) {
      byLot.set(
        part.lotId,
        addDecimal(
          byLot.get(part.lotId) ?? "0",
          incoming ? part.quantity : `-${part.quantity}`,
        ),
      );
    }
  }
  const result = new Map<string, HeldPart[]>();
  for (const [lineId, bins] of held) {
    const parts = [...bins].flatMap(([binId, byLot]): HeldPart[] => {
      const left = [...byLot]
        .filter(([, quantity]) => compareDecimal(quantity, "0") > 0)
        .map(([lotId, quantity]) => ({ lotId, quantity }));
      if (left.length === 0) return [];
      return [
        {
          binId,
          quantity: left.reduce(
            (sum, part) => addDecimal(sum, part.quantity),
            "0",
          ),
          lots: left.filter((part) => part.lotId !== ""),
        },
      ];
    });
    if (parts.length > 0) result.set(lineId, parts);
  }
  return result;
}

export const heldQuantity = (parts: readonly HeldPart[] | undefined) =>
  (parts ?? []).reduce((sum, part) => addDecimal(sum, part.quantity), "0");

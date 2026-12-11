import {
  compareDecimal,
  fitsQuantityColumn,
  roundDecimal,
} from "@margaya/apps";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  type InventoryDocumentKind,
  inventoryBalanceTable,
  inventoryDocumentLineTable,
  type inventoryDocumentTable,
  inventoryItemSettingsTable,
  inventoryLocationTable,
  inventoryReasonTable,
  inventorySiteSettingsTable,
} from "../database/schema";
import {
  type Executor,
  loadBins,
  loadStockItems,
  type StockBin,
  type StockItem,
  toItemQuantity,
} from "../inventory/catalog";
import { MAX_DOCUMENT_LINES } from "./types";

// A document's lines: from what a person typed to rows in the item's own
// unit, with every id checked against the workspace and the right site.

export type DocumentRow = typeof inventoryDocumentTable.$inferSelect;
export type LineRow = typeof inventoryDocumentLineTable.$inferSelect;
export type NewLineRow = Omit<
  typeof inventoryDocumentLineTable.$inferInsert,
  "workspaceId" | "documentId"
>;

export type LineInput = {
  itemId: string;
  /** As typed, in `unitId` or the item's own unit. */
  quantity: string;
  unitId?: string | null;
  /** Adjustments only. */
  direction?: "in" | "out" | null;
  /** Left out: the usual bin is chosen. Null: at the site, in no bin. */
  fromBinId?: string | null;
  toBinId?: string | null;
  reasonId?: string | null;
  note?: string | null;
  sourceLineId?: string | null;
};

export type DocumentPlace = {
  workspaceId: string;
  kind: InventoryDocumentKind;
  siteId: string;
  /** Transfers to another site. */
  toSiteId: string | null;
};

/** The quantity that counts: after a correction, when there was one. */
export const effectiveQuantity = (
  line: Pick<LineRow, "quantity" | "correctedQuantity">,
): string => roundDecimal(line.correctedQuantity ?? line.quantity);

export const isSiteTransfer = (
  document: Pick<DocumentRow, "kind" | "siteId" | "toSiteId">,
): boolean =>
  document.kind === "transfer" &&
  document.toSiteId !== null &&
  document.toSiteId !== document.siteId;

const usesFrom = (kind: InventoryDocumentKind, direction?: string | null) =>
  kind === "shipment" ||
  kind === "transfer" ||
  (kind === "adjustment" && direction === "out");
const usesTo = (kind: InventoryDocumentKind, direction?: string | null) =>
  kind === "receipt" ||
  kind === "transfer" ||
  (kind === "adjustment" && direction === "in");

const pairKey = (itemId: string, siteId: string) => `${itemId}|${siteId}`;

/**
 * Where a line usually goes or comes from, per item and site: arrivals go
 * to the item's own default bin, then the site's receiving bin; withdrawals
 * come from the bin with the most available stock. Only active bins.
 */
export async function usualBins(
  executor: Executor,
  workspaceId: string,
  pairs: readonly { itemId: string; siteId: string; use: "in" | "out" }[],
): Promise<{
  incoming: (itemId: string, siteId: string) => string | null;
  outgoing: (itemId: string, siteId: string) => string | null;
}> {
  const into = pairs.filter((pair) => pair.use === "in");
  const out = pairs.filter((pair) => pair.use === "out");
  const arrival = new Map<string, string>();
  const receiving = new Map<string, string>();
  const fullest = new Map<string, string | null>();
  if (into.length > 0) {
    const itemDefaults = await executor
      .select({
        itemId: inventoryItemSettingsTable.itemId,
        siteId: inventoryItemSettingsTable.siteId,
        binId: inventoryItemSettingsTable.defaultBinId,
      })
      .from(inventoryItemSettingsTable)
      .innerJoin(
        inventoryLocationTable,
        and(
          eq(
            inventoryLocationTable.registerItemId,
            inventoryItemSettingsTable.defaultBinId,
          ),
          eq(inventoryLocationTable.siteId, inventoryItemSettingsTable.siteId),
          eq(inventoryLocationTable.active, true),
        ),
      )
      .where(
        and(
          eq(inventoryItemSettingsTable.workspaceId, workspaceId),
          inArray(inventoryItemSettingsTable.itemId, [
            ...new Set(into.map((pair) => pair.itemId)),
          ]),
        ),
      );
    for (const row of itemDefaults) {
      if (row.binId) arrival.set(pairKey(row.itemId, row.siteId), row.binId);
    }
    const siteDefaults = await executor
      .select({
        siteId: inventorySiteSettingsTable.siteId,
        binId: inventorySiteSettingsTable.defaultReceivingBinId,
      })
      .from(inventorySiteSettingsTable)
      .innerJoin(
        inventoryLocationTable,
        and(
          eq(
            inventoryLocationTable.registerItemId,
            inventorySiteSettingsTable.defaultReceivingBinId,
          ),
          eq(inventoryLocationTable.siteId, inventorySiteSettingsTable.siteId),
          eq(inventoryLocationTable.active, true),
        ),
      )
      .where(eq(inventorySiteSettingsTable.workspaceId, workspaceId));
    for (const row of siteDefaults) {
      if (row.binId) receiving.set(row.siteId, row.binId);
    }
  }
  if (out.length > 0) {
    const rows = await executor
      .select({
        itemId: inventoryBalanceTable.itemId,
        siteId: inventoryBalanceTable.siteId,
        binId: inventoryBalanceTable.binId,
      })
      .from(inventoryBalanceTable)
      .leftJoin(
        inventoryLocationTable,
        eq(inventoryLocationTable.registerItemId, inventoryBalanceTable.binId),
      )
      .where(
        and(
          eq(inventoryBalanceTable.workspaceId, workspaceId),
          inArray(inventoryBalanceTable.itemId, [
            ...new Set(out.map((pair) => pair.itemId)),
          ]),
          sql`${inventoryBalanceTable.onHand} > 0`,
          sql`${inventoryLocationTable.nettable} is not false`,
        ),
      )
      .orderBy(
        sql`${inventoryBalanceTable.onHand} desc`,
        asc(inventoryBalanceTable.binKey),
      );
    for (const row of rows) {
      const key = pairKey(row.itemId, row.siteId);
      if (!fullest.has(key)) fullest.set(key, row.binId);
    }
  }
  return {
    incoming: (itemId, siteId) =>
      arrival.get(pairKey(itemId, siteId)) ?? receiving.get(siteId) ?? null,
    outgoing: (itemId, siteId) => fullest.get(pairKey(itemId, siteId)) ?? null,
  };
}

const bad = (message: string) => new HTTPException(400, { message });

/** A bin of the line must exist in the workspace, at the site it is for. */
export function assertBinAt(
  bins: ReadonlyMap<string, StockBin>,
  binId: string | null | undefined,
  siteId: string,
): void {
  if (!binId) return;
  const bin = bins.get(binId);
  if (!bin) throw bad("Stock location not found");
  if (bin.siteId !== siteId) throw bad(`${bin.code} belongs to another site`);
}

export async function assertReasons(
  executor: Executor,
  workspaceId: string,
  reasonIds: Iterable<string | null | undefined>,
): Promise<void> {
  const ids = [...new Set(reasonIds)].filter((id): id is string => Boolean(id));
  if (ids.length === 0) return;
  const rows = await executor
    .select({ id: inventoryReasonTable.id })
    .from(inventoryReasonTable)
    .where(
      and(
        eq(inventoryReasonTable.workspaceId, workspaceId),
        inArray(inventoryReasonTable.id, ids),
      ),
    );
  if (rows.length !== ids.length) throw bad("Reason not found");
}

/** The rows for typed lines: 400 for an unknown id or a bad quantity. */
export async function prepareLines(
  executor: Executor,
  place: DocumentPlace,
  inputs: readonly LineInput[],
  firstPosition = 0,
): Promise<NewLineRow[]> {
  if (inputs.length === 0) return [];
  if (firstPosition + inputs.length > MAX_DOCUMENT_LINES) {
    throw bad(`A document has at most ${MAX_DOCUMENT_LINES} lines`);
  }
  const { workspaceId, kind, siteId } = place;
  const toSiteId = place.toSiteId ?? siteId;
  const items = await loadStockItems(
    executor,
    workspaceId,
    inputs.map((line) => line.itemId),
  );
  const bins = await loadBins(
    executor,
    workspaceId,
    inputs.flatMap((line) => [line.fromBinId, line.toBinId]).filter(isId),
  );
  await assertReasons(
    executor,
    workspaceId,
    inputs.map((line) => line.reasonId),
  );
  const usual = await usualBins(
    executor,
    workspaceId,
    inputs.flatMap((line) => [
      ...(usesTo(kind, line.direction) && line.toBinId === undefined
        ? [{ itemId: line.itemId, siteId: toSiteId, use: "in" as const }]
        : []),
      ...(usesFrom(kind, line.direction) && line.fromBinId === undefined
        ? [{ itemId: line.itemId, siteId, use: "out" as const }]
        : []),
    ]),
  );
  const rows: NewLineRow[] = [];
  for (const [index, line] of inputs.entries()) {
    const item = items.get(line.itemId);
    if (!item) throw bad("Item not found");
    if (kind === "adjustment" && !line.direction) {
      throw bad("direction: an adjustment line is either in or out");
    }
    const from = usesFrom(kind, line.direction);
    const to = usesTo(kind, line.direction);
    assertBinAt(bins, from ? line.fromBinId : null, siteId);
    assertBinAt(bins, to ? line.toBinId : null, toSiteId);
    const quantity = await itemQuantity(executor, workspaceId, item, line);
    rows.push({
      itemId: item.id,
      ...quantity,
      direction: kind === "adjustment" ? (line.direction ?? null) : null,
      fromBinId: !from
        ? null
        : line.fromBinId === undefined
          ? usual.outgoing(item.id, siteId)
          : line.fromBinId,
      toBinId: !to
        ? null
        : line.toBinId === undefined
          ? kind === "transfer" && toSiteId === siteId
            ? null
            : usual.incoming(item.id, toSiteId)
          : line.toBinId,
      reasonId: kind === "adjustment" ? (line.reasonId ?? null) : null,
      note: line.note?.trim() || null,
      sourceLineId: line.sourceLineId ?? null,
      position: firstPosition + index,
    });
  }
  return rows;
}

const isId = (id: string | null | undefined): id is string => Boolean(id);

/** A typed quantity as the line's columns; above zero, 400 otherwise. */
export async function itemQuantity(
  executor: Executor,
  workspaceId: string,
  item: StockItem,
  input: { quantity: string; unitId?: string | null },
) {
  if (
    !fitsQuantityColumn(input.quantity) ||
    compareDecimal(input.quantity, "0") <= 0
  ) {
    throw bad("quantity: a number above zero");
  }
  const quantity = await toItemQuantity(executor, {
    workspaceId,
    item,
    quantity: input.quantity,
    unitId: input.unitId,
  });
  if (
    !fitsQuantityColumn(quantity.quantity) ||
    compareDecimal(quantity.quantity, "0") <= 0
  ) {
    throw bad("quantity: a number above zero");
  }
  return quantity;
}

/** Lines in order; `lock` takes them by id, the order postings lock in. */
export async function loadLines(
  executor: Executor,
  documentId: string,
  lock = false,
): Promise<LineRow[]> {
  const query = executor
    .select()
    .from(inventoryDocumentLineTable)
    .where(eq(inventoryDocumentLineTable.documentId, documentId))
    .orderBy(asc(inventoryDocumentLineTable.id));
  const rows = lock ? await query.for("update") : await query;
  // The rest of a part-moved line shares its position and comes after it.
  return rows.sort(
    (a, b) =>
      a.position - b.position ||
      a.createdAt.getTime() - b.createdAt.getTime() ||
      (a.id < b.id ? -1 : 1),
  );
}

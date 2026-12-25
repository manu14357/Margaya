import {
  addDecimal,
  compareDecimal,
  divideDecimal,
  roundDecimal,
} from "@margaya/apps";
import {
  and,
  asc,
  desc,
  eq,
  ilike,
  inArray,
  isNull,
  ne,
  notInArray,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  inventoryDocumentLineLotTable,
  inventoryDocumentLineTable,
  inventoryDocumentTable,
  itemTable,
  purchaseOrderLineTable,
  purchaseOrderTable,
  qualityIssueTable,
  type SupplierReturnStatus,
  siteTable,
  supplierBillTable,
  supplierCarTable,
  supplierReturnLineTable,
  supplierReturnTable,
  supplierTable,
  unitTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { type Executor, loadBins } from "../inventory/catalog";
import { postSourceDocument } from "../inventory-document/post-source";
import { registerDocumentSource } from "../inventory-document/sources";
import { takeNextNumber } from "../numbering/service";
import { createPurchaseOrder } from "../purchase-order/create";
import { publishPurchasingChange } from "../purchasing/platform";
import { recordEvent } from "../record-event";
import { escapeLikePattern } from "../search/like-pattern";
import { assertQuantityFitsItem } from "../unit/service";
import {
  type PostingContext,
  type Transaction,
  withSafePosting,
} from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import {
  MAX_RETURN_LINES,
  SUPPLIER_RETURN_NOT_FOUND,
  SUPPLIER_RETURN_RECORD_TYPE,
  type SupplierReturnEvent,
  type SupplierReturnEventData,
} from "./types";

// Supplier returns: received goods sent back to their supplier with a
// reason. The return keeps no stock of its own: shipping it posts a shipment
// through Inventory (source "supplier_return"), and voiding that shipment
// puts the return back to draft. A line taken from a receipt line may send
// back at most what that line received, less what other returns that are
// not cancelled take of it; shipping checks that again with the receipt
// lines locked, so two returns can't both take the last pieces.

type ReturnRow = typeof supplierReturnTable.$inferSelect;
type LineRow = typeof supplierReturnLineTable.$inferSelect;

export type ReturnLineInput = {
  /** A posted receipt line of a purchase order; its item and bin follow. */
  receiptLineId?: string | null;
  /** A line typed in: the item, for goods not traced to a receipt. */
  itemId?: string | null;
  quantity: string;
  binId?: string | null;
  reason: string;
};

export type ReturnFields = {
  reason?: string | null;
  supplierRma?: string | null;
  qualityIssueId?: string | null;
  supplierCarId?: string | null;
  notes?: string | null;
  carrier?: string | null;
  trackingNumber?: string | null;
  /** Decimal text; the caller may see prices. */
  restockingFee?: string | null;
};

type Actor = { workspaceId: string; userId: string };

const notFound = () =>
  new HTTPException(404, { message: SUPPLIER_RETURN_NOT_FOUND });
const conflict = (message: string) => new HTTPException(409, { message });
const bad = (message: string) => new HTTPException(400, { message });

const cleanText = (value: string | null | undefined) =>
  value === undefined ? undefined : value?.trim() || null;

// --- receipt lines ------------------------------------------------------

type ReceiptLine = {
  id: string;
  documentId: string;
  documentNumber: string;
  postingDate: string | null;
  siteId: string | null;
  purchaseOrderId: string;
  purchaseOrderLineId: string | null;
  itemId: string;
  binId: string | null;
  received: string;
  qualityIssueId: string | null;
};

/** Posted receipt lines of purchase orders, by id or by order. */
async function receiptLines(
  executor: Executor,
  workspaceId: string,
  where: { lineIds?: readonly string[]; purchaseOrderId?: string },
): Promise<ReceiptLine[]> {
  const lines = inventoryDocumentLineTable;
  const docs = inventoryDocumentTable;
  const rows = await executor
    .select({
      id: lines.id,
      documentId: docs.id,
      documentNumber: docs.number,
      postingDate: docs.postingDate,
      siteId: docs.siteId,
      purchaseOrderId: docs.sourceId,
      purchaseOrderLineId: lines.sourceLineId,
      itemId: lines.itemId,
      binId: lines.toBinId,
      quantity: lines.quantity,
      correctedQuantity: lines.correctedQuantity,
      qualityIssueId: lines.qualityIssueId,
    })
    .from(lines)
    .innerJoin(docs, eq(docs.id, lines.documentId))
    .where(
      and(
        eq(docs.workspaceId, workspaceId),
        eq(docs.kind, "receipt"),
        eq(docs.status, "posted"),
        eq(docs.sourceType, "purchase_order"),
        // Drop-shipped goods are at the customer, never in our stock.
        isNull(docs.linkedDocumentId),
        where.lineIds ? inArray(lines.id, [...where.lineIds]) : undefined,
        where.purchaseOrderId
          ? eq(docs.sourceId, where.purchaseOrderId)
          : undefined,
      ),
    )
    .orderBy(asc(docs.postedAt), asc(lines.position));
  return rows.flatMap((row) =>
    row.itemId && row.purchaseOrderId
      ? [
          {
            id: row.id,
            documentId: row.documentId,
            documentNumber: row.documentNumber,
            postingDate: row.postingDate,
            siteId: row.siteId,
            purchaseOrderId: row.purchaseOrderId,
            purchaseOrderLineId: row.purchaseOrderLineId,
            itemId: row.itemId,
            binId: row.binId,
            received: row.correctedQuantity ?? row.quantity,
            qualityIssueId: row.qualityIssueId,
          },
        ]
      : [],
  );
}

/** What returns not cancelled take of each receipt line, but `exceptId`'s. */
async function takenOf(
  executor: Executor,
  receiptLineIds: readonly string[],
  exceptReturnId: string | null,
): Promise<Map<string, string>> {
  if (receiptLineIds.length === 0) return new Map();
  const rows = await executor
    .select({
      receiptLineId: supplierReturnLineTable.receiptLineId,
      quantity: sql<string>`trim_scale(sum(${supplierReturnLineTable.quantity}))::text`,
    })
    .from(supplierReturnLineTable)
    .innerJoin(
      supplierReturnTable,
      eq(supplierReturnTable.id, supplierReturnLineTable.returnId),
    )
    .where(
      and(
        inArray(supplierReturnLineTable.receiptLineId, [...receiptLineIds]),
        ne(supplierReturnTable.status, "cancelled"),
        exceptReturnId ? ne(supplierReturnTable.id, exceptReturnId) : undefined,
      ),
    )
    .groupBy(supplierReturnLineTable.receiptLineId);
  return new Map(
    rows.flatMap((row) =>
      row.receiptLineId ? [[row.receiptLineId, row.quantity]] : [],
    ),
  );
}

/** Lots of each receipt line, as they stand after corrections. */
async function receiptLots(
  executor: Executor,
  receiptLineIds: readonly string[],
): Promise<Map<string, { lotId: string; quantity: string }[]>> {
  if (receiptLineIds.length === 0) return new Map();
  const rows = await executor
    .select({
      lineId: inventoryDocumentLineLotTable.lineId,
      lotId: inventoryDocumentLineLotTable.lotId,
      quantity: inventoryDocumentLineLotTable.quantity,
      correctedQuantity: inventoryDocumentLineLotTable.correctedQuantity,
    })
    .from(inventoryDocumentLineLotTable)
    .where(inArray(inventoryDocumentLineLotTable.lineId, [...receiptLineIds]));
  const out = new Map<string, { lotId: string; quantity: string }[]>();
  for (const row of rows) {
    const quantity = row.correctedQuantity ?? row.quantity;
    if (!row.lotId || compareDecimal(quantity, "0") <= 0) continue;
    const list = out.get(row.lineId) ?? [];
    list.push({ lotId: row.lotId, quantity });
    out.set(row.lineId, list);
  }
  return out;
}

type LotQuantity = { lotId: string; quantity: string };

/** Lots other returns (not cancelled) take of each receipt line. */
async function takenLots(
  executor: Executor,
  receiptLineIds: readonly string[],
  exceptReturnId: string | null,
): Promise<Map<string, LotQuantity[]>> {
  if (receiptLineIds.length === 0) return new Map();
  const rows = await executor
    .select({
      receiptLineId: supplierReturnLineTable.receiptLineId,
      lots: supplierReturnLineTable.lots,
    })
    .from(supplierReturnLineTable)
    .innerJoin(
      supplierReturnTable,
      eq(supplierReturnTable.id, supplierReturnLineTable.returnId),
    )
    .where(
      and(
        inArray(supplierReturnLineTable.receiptLineId, [...receiptLineIds]),
        ne(supplierReturnTable.status, "cancelled"),
        exceptReturnId ? ne(supplierReturnTable.id, exceptReturnId) : undefined,
      ),
    );
  const out = new Map<string, LotQuantity[]>();
  for (const row of rows) {
    if (!row.receiptLineId) continue;
    out.set(row.receiptLineId, [
      ...(out.get(row.receiptLineId) ?? []),
      ...row.lots,
    ]);
  }
  return out;
}

/** The first lots of a receipt line that cover `quantity`, less `taken`. */
export function allocateLots(
  lots: readonly LotQuantity[],
  quantity: string,
  taken: readonly LotQuantity[] = [],
): LotQuantity[] {
  const out: LotQuantity[] = [];
  let left = quantity;
  for (const lot of lots) {
    if (compareDecimal(left, "0") <= 0) break;
    const free = taken
      .filter((other) => other.lotId === lot.lotId)
      .reduce(
        (rest, other) => addDecimal(rest, `-${other.quantity}`),
        lot.quantity,
      );
    if (compareDecimal(free, "0") <= 0) continue;
    const take = compareDecimal(free, left) < 0 ? free : left;
    out.push({ lotId: lot.lotId, quantity: take });
    left = addDecimal(left, `-${take}`);
  }
  return out;
}

/** What may still go back of a receipt line: received less taken. */
export function returnableQuantity(received: string, taken: string): string {
  const left = addDecimal(received, `-${taken}`);
  return compareDecimal(left, "0") > 0 ? roundDecimal(left) : "0";
}

/** A purchase order's posted receipt lines and what may still go back. */
export async function listReturnable(
  workspaceId: string,
  purchaseOrderId: string,
) {
  const lines = await receiptLines(db, workspaceId, { purchaseOrderId });
  const taken = await takenOf(
    db,
    lines.map((line) => line.id),
    null,
  );
  const items = await itemLabels(
    db,
    workspaceId,
    lines.map((line) => line.itemId),
  );
  const bins = await binCodes(
    db,
    workspaceId,
    lines.flatMap((line) => line.binId ?? []),
  );
  return lines.map((line) => {
    const item = items.get(line.itemId);
    return {
      receiptLineId: line.id,
      documentId: line.documentId,
      documentNumber: line.documentNumber,
      postingDate: line.postingDate,
      siteId: line.siteId,
      itemId: line.itemId,
      itemNumber: item?.number ?? "",
      itemName: item?.name ?? "",
      unitCode: item?.unitCode ?? null,
      binId: line.binId,
      binCode: line.binId ? (bins.get(line.binId) ?? null) : null,
      received: roundDecimal(line.received),
      returnable: returnableQuantity(line.received, taken.get(line.id) ?? "0"),
      qualityIssueId: line.qualityIssueId,
    };
  });
}

const hasLots = (item: { tracking: string }) =>
  item.tracking === "batch" || item.tracking === "serial";

async function itemLabels(
  executor: Executor,
  workspaceId: string,
  ids: readonly string[],
) {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map();
  const rows = await executor
    .select({
      id: itemTable.id,
      number: itemTable.number,
      revision: itemTable.revision,
      name: itemTable.name,
      tracking: itemTable.tracking,
      unitCode: unitTable.code,
      unitDecimals: unitTable.decimals,
    })
    .from(itemTable)
    .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
    .where(
      and(
        eq(itemTable.workspaceId, workspaceId),
        inArray(itemTable.id, unique),
      ),
    );
  return new Map(rows.map((row) => [row.id, row]));
}

async function binCodes(
  executor: Executor,
  workspaceId: string,
  ids: readonly string[],
) {
  const bins = await loadBins(executor, workspaceId, ids);
  return new Map([...bins].map(([id, bin]) => [id, bin.code]));
}

// --- checks ------------------------------------------------------------

type PreparedLine = Omit<
  typeof supplierReturnLineTable.$inferInsert,
  "workspaceId" | "returnId"
>;

/**
 * Turns the lines asked for into rows, checking each against its receipt
 * line: the same order and site as the return, and no more than is left.
 */
async function prepareLines(
  executor: Executor,
  input: {
    workspaceId: string;
    returnId: string | null;
    purchaseOrderId: string | null;
    siteId: string;
    lines: readonly ReturnLineInput[];
  },
): Promise<PreparedLine[]> {
  if (input.lines.length > MAX_RETURN_LINES) {
    throw bad(`lines: at most ${MAX_RETURN_LINES}`);
  }
  const receiptIds = input.lines.flatMap((line) => line.receiptLineId ?? []);
  if (new Set(receiptIds).size !== receiptIds.length) {
    throw bad("lines: each receipt line once");
  }
  const receipts = new Map(
    (
      await receiptLines(executor, input.workspaceId, { lineIds: receiptIds })
    ).map((line) => [line.id, line]),
  );
  const taken = await takenOf(executor, receiptIds, input.returnId);
  const lots = await receiptLots(executor, receiptIds);
  const lotsTaken = await takenLots(executor, receiptIds, input.returnId);
  const items = await itemLabels(
    executor,
    input.workspaceId,
    input.lines.flatMap((line) => {
      const receipt = line.receiptLineId
        ? receipts.get(line.receiptLineId)
        : null;
      return receipt?.itemId ?? line.itemId ?? [];
    }),
  );
  const bins = await loadBins(
    executor,
    input.workspaceId,
    input.lines.flatMap((line) => line.binId ?? []),
  );
  for (const line of input.lines) {
    if (line.binId && bins.get(line.binId)?.siteId !== input.siteId) {
      throw bad("binId: a bin of the return's site");
    }
  }
  return input.lines.map((line, position) => {
    const quantity = roundDecimal(line.quantity);
    if (compareDecimal(quantity, "0") <= 0) {
      throw bad("quantity: a number above zero");
    }
    const reason = line.reason.trim();
    if (!reason) throw bad("reason: say why it goes back");
    if (line.receiptLineId) {
      const receipt = receipts.get(line.receiptLineId);
      // Only the return's own order: without one, or for another order's
      // line, the line may be one the person can't see.
      if (!receipt || receipt.purchaseOrderId !== input.purchaseOrderId) {
        throw new HTTPException(404, { message: "Receipt line not found" });
      }
      if (receipt.siteId && receipt.siteId !== input.siteId) {
        throw bad("lines: a receipt line of another site");
      }
      const left = returnableQuantity(
        receipt.received,
        taken.get(receipt.id) ?? "0",
      );
      if (compareDecimal(quantity, left) > 0) {
        const item = items.get(receipt.itemId);
        throw new HTTPException(422, {
          message: `${item?.number ?? "Item"}: at most ${left} can go back from receipt ${receipt.documentNumber}`,
        });
      }
      const item = items.get(receipt.itemId);
      // All that is left may go back, also a part piece received long ago.
      if (item && compareDecimal(quantity, left) !== 0) {
        assertQuantityFitsItem(quantity, item);
      }
      return {
        receiptLineId: receipt.id,
        purchaseOrderLineId: receipt.purchaseOrderLineId,
        itemId: receipt.itemId,
        quantity,
        binId: line.binId ?? receipt.binId,
        lots:
          item && hasLots(item)
            ? allocateLots(
                lots.get(receipt.id) ?? [],
                quantity,
                lotsTaken.get(receipt.id),
              )
            : [],
        reason,
        position,
      };
    }
    const item = line.itemId ? items.get(line.itemId) : null;
    if (!item) throw new HTTPException(404, { message: "Item not found" });
    if (hasLots(item)) {
      throw bad(
        `${item.number}: batch and serial items go back from a receipt line`,
      );
    }
    assertQuantityFitsItem(quantity, item);
    return {
      receiptLineId: null,
      purchaseOrderLineId: null,
      itemId: item.id,
      quantity,
      binId: line.binId ?? null,
      lots: [],
      reason,
      position,
    };
  });
}

async function assertLinks(
  executor: Executor,
  workspaceId: string,
  supplierId: string,
  fields: ReturnFields,
) {
  if (fields.qualityIssueId) {
    const [issue] = await executor
      .select({ id: qualityIssueTable.id })
      .from(qualityIssueTable)
      .where(
        and(
          eq(qualityIssueTable.id, fields.qualityIssueId),
          eq(qualityIssueTable.workspaceId, workspaceId),
        ),
      )
      .limit(1);
    if (!issue) throw new HTTPException(404, { message: "NCR not found" });
  }
  if (fields.supplierCarId) {
    const [car] = await executor
      .select({ id: supplierCarTable.id })
      .from(supplierCarTable)
      .where(
        and(
          eq(supplierCarTable.id, fields.supplierCarId),
          eq(supplierCarTable.workspaceId, workspaceId),
          eq(supplierCarTable.supplierId, supplierId),
        ),
      )
      .limit(1);
    if (!car) throw new HTTPException(404, { message: "SCAR not found" });
  }
}

/** The newest SCAR an NCR raised with the supplier that is not closed. */
async function scarOf(
  executor: Executor,
  workspaceId: string,
  supplierId: string,
  issueId: string,
): Promise<string | null> {
  const [car] = await executor
    .select({ id: supplierCarTable.id })
    .from(supplierCarTable)
    .where(
      and(
        eq(supplierCarTable.workspaceId, workspaceId),
        eq(supplierCarTable.supplierId, supplierId),
        eq(supplierCarTable.issueId, issueId),
        ne(supplierCarTable.status, "closed"),
      ),
    )
    .orderBy(desc(supplierCarTable.createdAt))
    .limit(1);
  return car?.id ?? null;
}

async function loadSupplierRow(
  executor: Executor,
  workspaceId: string,
  supplierId: string,
) {
  const [row] = await executor
    .select({ id: supplierTable.id, name: supplierTable.name })
    .from(supplierTable)
    .where(
      and(
        eq(supplierTable.id, supplierId),
        eq(supplierTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  if (!row) throw new HTTPException(404, { message: "Supplier not found" });
  return row;
}

async function loadOrderRow(
  executor: Executor,
  workspaceId: string,
  orderId: string,
) {
  const [row] = await executor
    .select({
      id: purchaseOrderTable.id,
      supplierId: purchaseOrderTable.supplierId,
      projectId: purchaseOrderTable.projectId,
      shipToSiteId: purchaseOrderTable.shipToSiteId,
    })
    .from(purchaseOrderTable)
    .where(
      and(
        eq(purchaseOrderTable.id, orderId),
        eq(purchaseOrderTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  if (!row) throw new HTTPException(404, { message: "Order not found" });
  return row;
}

async function assertSite(executor: Executor, workspaceId: string, id: string) {
  const [site] = await executor
    .select({ id: siteTable.id })
    .from(siteTable)
    .where(and(eq(siteTable.id, id), eq(siteTable.workspaceId, workspaceId)))
    .limit(1);
  if (!site) throw new HTTPException(404, { message: "Site not found" });
}

// --- events ------------------------------------------------------------

async function projectOf(executor: Executor, row: ReturnRow) {
  if (!row.purchaseOrderId) return null;
  const [order] = await executor
    .select({ projectId: purchaseOrderTable.projectId })
    .from(purchaseOrderTable)
    .where(eq(purchaseOrderTable.id, row.purchaseOrderId))
    .limit(1);
  return order?.projectId ?? null;
}

async function announce(
  context: PostingContext,
  event: SupplierReturnEvent,
  row: ReturnRow,
  userId: string | null,
) {
  const projectId = await projectOf(context.tx, row);
  const data: SupplierReturnEventData = {
    workspaceId: row.workspaceId,
    returnId: row.id,
    number: row.number,
    supplierId: row.supplierId,
    purchaseOrderId: row.purchaseOrderId,
    status: row.status,
    userId,
  };
  context.afterCommit(() => {
    void publishEvent(event, data);
    return publishPurchasingChange({
      workspaceId: row.workspaceId,
      recordType: SUPPLIER_RETURN_RECORD_TYPE,
      recordId: row.id,
      projectId,
    });
  });
}

function history(
  tx: Transaction,
  row: ReturnRow,
  action: string,
  userId: string | null,
  changes: Record<string, unknown> = {},
) {
  return recordEvent(tx, {
    workspaceId: row.workspaceId,
    recordType: SUPPLIER_RETURN_RECORD_TYPE,
    recordId: row.id,
    action,
    actorId: userId,
    changes,
  });
}

// --- writes ------------------------------------------------------------

export async function lockReturn(
  tx: Transaction,
  workspaceId: string,
  returnId: string,
): Promise<ReturnRow | undefined> {
  const [row] = await tx
    .select()
    .from(supplierReturnTable)
    .where(
      and(
        eq(supplierReturnTable.id, returnId),
        eq(supplierReturnTable.workspaceId, workspaceId),
      ),
    )
    .for("update");
  return row;
}

async function lockDraft(tx: Transaction, workspaceId: string, id: string) {
  const row = await lockReturn(tx, workspaceId, id);
  if (!row) throw notFound();
  if (row.status !== "draft") {
    throw conflict("Only a draft return can change");
  }
  return row;
}

export async function createReturn(
  context: PostingContext,
  input: Actor &
    ReturnFields & {
      supplierId?: string | null;
      purchaseOrderId?: string | null;
      siteId?: string | null;
      lines: readonly ReturnLineInput[];
    },
): Promise<ReturnRow> {
  const { tx } = context;
  const order = input.purchaseOrderId
    ? await loadOrderRow(tx, input.workspaceId, input.purchaseOrderId)
    : null;
  const supplierId = order?.supplierId ?? input.supplierId;
  if (!supplierId) throw bad("supplierId: choose a supplier or an order");
  if (order && input.supplierId && input.supplierId !== order.supplierId) {
    throw bad("supplierId: the order is from another supplier");
  }
  const supplier = await loadSupplierRow(tx, input.workspaceId, supplierId);
  const firstReceipt = input.lines.find((line) => line.receiptLineId);
  const fromReceipt = firstReceipt?.receiptLineId
    ? (
        await receiptLines(tx, input.workspaceId, {
          lineIds: [firstReceipt.receiptLineId],
        })
      )[0]
    : undefined;
  const siteId =
    input.siteId ?? fromReceipt?.siteId ?? order?.shipToSiteId ?? null;
  if (!siteId) throw bad("siteId: choose the site it leaves from");
  await assertSite(tx, input.workspaceId, siteId);
  const fields = cleanFields(input);
  const qualityIssueId =
    fields.qualityIssueId ?? fromReceipt?.qualityIssueId ?? null;
  await assertLinks(tx, input.workspaceId, supplier.id, {
    ...fields,
    qualityIssueId,
  });
  // The NCR's open SCAR to this supplier comes along, unless one was chosen.
  const supplierCarId =
    fields.supplierCarId !== undefined || !qualityIssueId
      ? (fields.supplierCarId ?? null)
      : await scarOf(tx, input.workspaceId, supplier.id, qualityIssueId);
  const lines = await prepareLines(tx, {
    workspaceId: input.workspaceId,
    returnId: null,
    purchaseOrderId: order?.id ?? null,
    siteId,
    lines: input.lines,
  });
  const number = await takeNextNumber(tx, {
    workspaceId: input.workspaceId,
    sequenceKey: SUPPLIER_RETURN_RECORD_TYPE,
  });
  const [row] = await tx
    .insert(supplierReturnTable)
    .values({
      workspaceId: input.workspaceId,
      number,
      supplierId: supplier.id,
      purchaseOrderId: order?.id ?? null,
      siteId,
      ...fields,
      qualityIssueId,
      supplierCarId,
      createdBy: input.userId,
    })
    .returning();
  if (!row) throw new Error("The return was not saved");
  if (lines.length > 0) {
    await tx.insert(supplierReturnLineTable).values(
      lines.map((line) => ({
        ...line,
        workspaceId: input.workspaceId,
        returnId: row.id,
      })),
    );
  }
  await history(tx, row, "created", input.userId, { lines: lines.length });
  await announce(context, "supplier_return.created", row, input.userId);
  return row;
}

function cleanFields(input: ReturnFields): ReturnFields {
  return Object.fromEntries(
    Object.entries({
      reason: cleanText(input.reason),
      supplierRma: cleanText(input.supplierRma),
      qualityIssueId: input.qualityIssueId,
      supplierCarId: input.supplierCarId,
      notes: cleanText(input.notes),
      carrier: cleanText(input.carrier),
      trackingNumber: cleanText(input.trackingNumber),
      restockingFee:
        input.restockingFee === undefined
          ? undefined
          : input.restockingFee && compareDecimal(input.restockingFee, "0") > 0
            ? roundDecimal(input.restockingFee, 4)
            : null,
    }).filter(([, value]) => value !== undefined),
  ) as ReturnFields;
}

export async function updateReturn(
  context: PostingContext,
  input: Actor & { returnId: string; patch: ReturnFields },
): Promise<ReturnRow> {
  const { tx } = context;
  const fields = cleanFields(input.patch);
  // The fee is often agreed after the goods left: it changes on a shipped
  // return too. Everything else only on a draft.
  const onlyFee = Object.keys(fields).every((key) => key === "restockingFee");
  const row = onlyFee
    ? await lockReturn(tx, input.workspaceId, input.returnId)
    : await lockDraft(tx, input.workspaceId, input.returnId);
  if (!row) throw notFound();
  if (row.status === "cancelled") {
    throw conflict("A cancelled return doesn't change");
  }
  await assertLinks(tx, input.workspaceId, row.supplierId, fields);
  const changed = Object.keys(fields).filter((key) =>
    key === "restockingFee"
      ? (row.restockingFee === null
          ? null
          : roundDecimal(row.restockingFee, 4)) !== fields.restockingFee
      : (row as Record<string, unknown>)[key] !==
        (fields as Record<string, unknown>)[key],
  );
  if (changed.length === 0) return row;
  const [saved] = await tx
    .update(supplierReturnTable)
    .set(fields)
    .where(eq(supplierReturnTable.id, row.id))
    .returning();
  if (!saved) throw notFound();
  await history(tx, saved, "updated", input.userId, { fields: changed });
  await announce(context, "supplier_return.updated", saved, input.userId);
  return saved;
}

/** Replaces a draft's lines with those asked for. */
export async function setReturnLines(
  context: PostingContext,
  input: Actor & { returnId: string; lines: readonly ReturnLineInput[] },
): Promise<ReturnRow> {
  const { tx } = context;
  const row = await lockDraft(tx, input.workspaceId, input.returnId);
  const lines = await prepareLines(tx, {
    workspaceId: input.workspaceId,
    returnId: row.id,
    purchaseOrderId: row.purchaseOrderId,
    siteId: row.siteId,
    lines: input.lines,
  });
  await tx
    .delete(supplierReturnLineTable)
    .where(eq(supplierReturnLineTable.returnId, row.id));
  if (lines.length > 0) {
    await tx.insert(supplierReturnLineTable).values(
      lines.map((line) => ({
        ...line,
        workspaceId: row.workspaceId,
        returnId: row.id,
      })),
    );
  }
  await history(tx, row, "lines_changed", input.userId, {
    lines: lines.length,
  });
  await announce(context, "supplier_return.updated", row, input.userId);
  return row;
}

export async function cancelReturn(
  context: PostingContext,
  input: Actor & { returnId: string },
): Promise<ReturnRow> {
  const { tx } = context;
  const row = await lockDraft(tx, input.workspaceId, input.returnId);
  const [saved] = await tx
    .update(supplierReturnTable)
    .set({
      status: "cancelled",
      cancelledBy: input.userId,
      cancelledAt: new Date(),
    })
    .where(eq(supplierReturnTable.id, row.id))
    .returning();
  if (!saved) throw notFound();
  await history(tx, saved, "cancelled", input.userId);
  await announce(context, "supplier_return.cancelled", saved, input.userId);
  return saved;
}

/** A cancelled return back to draft; its lines are checked again on ship. */
export async function reopenReturn(
  context: PostingContext,
  input: Actor & { returnId: string },
): Promise<ReturnRow> {
  const { tx } = context;
  const row = await lockReturn(tx, input.workspaceId, input.returnId);
  if (!row) throw notFound();
  if (row.status !== "cancelled") {
    throw conflict("Only a cancelled return can be reopened");
  }
  const [saved] = await tx
    .update(supplierReturnTable)
    .set({ status: "draft", cancelledBy: null, cancelledAt: null })
    .where(eq(supplierReturnTable.id, row.id))
    .returning();
  if (!saved) throw notFound();
  await history(tx, saved, "reopened", input.userId);
  await announce(context, "supplier_return.reopened", saved, input.userId);
  return saved;
}

/**
 * Ships a draft: one posted shipment through Inventory with every line.
 * The receipt lines it takes from are locked first and the caps read
 * again, so a return made at the same moment waits and then sees this one.
 */
export async function shipReturn(input: {
  workspaceId: string;
  userId: string;
  returnId: string;
  postStock: boolean;
  postingDate?: string | null;
  acknowledgedWarnings?: readonly string[];
  idempotencyKey?: string | null;
}): Promise<{ documentId: string; number: string }> {
  const { result } = await withSafePosting(
    {
      workspaceId: input.workspaceId,
      userId: input.userId,
      scope: "supplier_return_ship",
      recordType: SUPPLIER_RETURN_RECORD_TYPE,
      recordId: input.returnId,
      idempotencyKey: input.idempotencyKey,
      lock: (tx) => lockReturn(tx, input.workspaceId, input.returnId),
      notFoundMessage: SUPPLIER_RETURN_NOT_FOUND,
    },
    async (row, context) => {
      const { tx } = context;
      if (row.status !== "draft") {
        throw conflict("Only a draft return can be shipped");
      }
      const lines = await tx
        .select()
        .from(supplierReturnLineTable)
        .where(eq(supplierReturnLineTable.returnId, row.id))
        .orderBy(asc(supplierReturnLineTable.position));
      if (lines.length === 0) throw conflict("Add a line first");
      const receiptIds = lines
        .flatMap((line) => line.receiptLineId ?? [])
        .sort();
      if (receiptIds.length > 0) {
        await tx
          .select({ id: inventoryDocumentLineTable.id })
          .from(inventoryDocumentLineTable)
          .where(inArray(inventoryDocumentLineTable.id, receiptIds))
          .orderBy(asc(inventoryDocumentLineTable.id))
          .for("update");
      }
      // Checks every line again against what others took meanwhile, and
      // takes lots no other return took.
      const ready = await prepareLines(tx, {
        workspaceId: row.workspaceId,
        returnId: row.id,
        purchaseOrderId: row.purchaseOrderId,
        siteId: row.siteId,
        lines: lines.map(lineInput),
      });
      const lots = lines.map((line, index) => ready[index]?.lots ?? line.lots);
      for (const [index, line] of lines.entries()) {
        if (JSON.stringify(lots[index]) === JSON.stringify(line.lots)) continue;
        await tx
          .update(supplierReturnLineTable)
          .set({ lots: lots[index] })
          .where(eq(supplierReturnLineTable.id, line.id));
      }
      const supplier = await loadSupplierRow(
        tx,
        row.workspaceId,
        row.supplierId,
      );
      const posted = await postSourceDocument(context, {
        workspaceId: row.workspaceId,
        userId: input.userId,
        kind: "shipment",
        siteId: row.siteId,
        postingDate:
          input.postingDate ?? (await workspaceToday(row.workspaceId, tx)),
        source: { type: SUPPLIER_RETURN_RECORD_TYPE, id: row.id },
        partnerName: supplier.name,
        reference: row.supplierRma ?? row.number,
        notes: row.reason,
        carrier: row.carrier,
        trackingNumber: row.trackingNumber,
        postStock: input.postStock,
        acknowledgedWarnings: input.acknowledgedWarnings,
        lines: lines.map((line, index) => ({
          itemId: line.itemId,
          quantity: line.quantity,
          binId: line.binId,
          sourceLineId: line.id,
          note: line.reason,
          lots: lots[index]?.length ? lots[index] : undefined,
        })),
      });
      const [saved] = await tx
        .update(supplierReturnTable)
        .set({
          status: "shipped",
          documentId: posted.documentId,
          shippedBy: input.userId,
          shippedAt: new Date(),
        })
        .where(eq(supplierReturnTable.id, row.id))
        .returning();
      if (!saved) throw notFound();
      await history(tx, saved, "shipped", input.userId, {
        document: posted.number,
      });
      await announce(context, "supplier_return.shipped", saved, input.userId);
      return { documentId: posted.documentId, number: posted.number };
    },
  );
  return result;
}

const lineInput = (line: LineRow): ReturnLineInput => ({
  receiptLineId: line.receiptLineId,
  itemId: line.itemId,
  quantity: line.quantity,
  binId: line.binId,
  reason: line.reason,
});

// Voiding the shipment puts the return back to draft, ready to ship again
// or to cancel. A correction of one line would leave the return half sent,
// so it is refused: void the shipment and ship the return again.
registerDocumentSource(SUPPLIER_RETURN_RECORD_TYPE, {
  read: { purchase_order: ["read"] },
  async onReversed(context, input) {
    const { tx } = context;
    const row = await lockReturn(tx, input.workspaceId, input.sourceId);
    if (!row || row.documentId !== input.documentId) return;
    const lines = await tx
      .select({
        id: supplierReturnLineTable.id,
        quantity: supplierReturnLineTable.quantity,
      })
      .from(supplierReturnLineTable)
      .where(eq(supplierReturnLineTable.returnId, row.id));
    const back = new Map<string, string>();
    for (const entry of input.lines) {
      back.set(
        entry.sourceLineId,
        addDecimal(back.get(entry.sourceLineId) ?? "0", entry.quantity),
      );
    }
    const whole = lines.every(
      (line) => compareDecimal(back.get(line.id) ?? "0", line.quantity) >= 0,
    );
    if (!whole) {
      throw conflict(
        "This shipment sends a supplier return: void the whole shipment instead of correcting a line",
      );
    }
    // A credit for it would go on taking off what is owed for goods that
    // are back in stock.
    const [credit] = await tx
      .select({ number: supplierBillTable.number })
      .from(supplierBillTable)
      .where(
        and(
          eq(supplierBillTable.supplierReturnId, row.id),
          ne(supplierBillTable.status, "void"),
        ),
      )
      .limit(1);
    if (credit) {
      throw conflict(
        `${credit.number} credits this return. Void the credit first.`,
      );
    }
    const [saved] = await tx
      .update(supplierReturnTable)
      .set({
        status: "draft",
        documentId: null,
        shippedBy: null,
        shippedAt: null,
      })
      .where(eq(supplierReturnTable.id, row.id))
      .returning();
    if (!saved) return;
    await history(tx, saved, "unshipped", input.userId);
    await announce(context, "supplier_return.unshipped", saved, input.userId);
  },
  async label(workspaceId, sourceIds) {
    if (sourceIds.length === 0) return new Map();
    const rows = await db
      .select({
        id: supplierReturnTable.id,
        number: supplierReturnTable.number,
        projectId: purchaseOrderTable.projectId,
      })
      .from(supplierReturnTable)
      .leftJoin(
        purchaseOrderTable,
        eq(purchaseOrderTable.id, supplierReturnTable.purchaseOrderId),
      )
      .where(
        and(
          eq(supplierReturnTable.workspaceId, workspaceId),
          inArray(supplierReturnTable.id, sourceIds),
        ),
      );
    return new Map(
      rows.map((row) => [
        row.id,
        { number: row.number, projectId: row.projectId ?? null },
      ]),
    );
  },
});

// --- reads -------------------------------------------------------------

/** Rows whose order is in a hidden project are left out. */
function visible(hidden: readonly string[]): SQL | undefined {
  if (hidden.length === 0) return undefined;
  return or(
    isNull(supplierReturnTable.purchaseOrderId),
    isNull(purchaseOrderTable.projectId),
    notInArray(purchaseOrderTable.projectId, [...hidden]),
  );
}

export async function listReturns(
  workspaceId: string,
  query: {
    status?: SupplierReturnStatus;
    supplierId?: string;
    purchaseOrderId?: string;
    q?: string;
    limit: number;
    offset: number;
  },
  hidden: readonly string[],
) {
  const text = query.q?.trim();
  const where = and(
    eq(supplierReturnTable.workspaceId, workspaceId),
    query.status ? eq(supplierReturnTable.status, query.status) : undefined,
    query.supplierId
      ? eq(supplierReturnTable.supplierId, query.supplierId)
      : undefined,
    query.purchaseOrderId
      ? eq(supplierReturnTable.purchaseOrderId, query.purchaseOrderId)
      : undefined,
    text
      ? or(
          ilike(supplierReturnTable.number, `%${escapeLikePattern(text)}%`),
          ilike(supplierTable.name, `%${escapeLikePattern(text)}%`),
          ilike(
            supplierReturnTable.supplierRma,
            `%${escapeLikePattern(text)}%`,
          ),
        )
      : undefined,
    visible(hidden),
  );
  const lineCount = sql<number>`(select count(*)::int from ${supplierReturnLineTable} where ${supplierReturnLineTable.returnId} = ${supplierReturnTable.id})`;
  const rows = await db
    .select({
      id: supplierReturnTable.id,
      number: supplierReturnTable.number,
      status: supplierReturnTable.status,
      supplierId: supplierReturnTable.supplierId,
      supplierName: supplierTable.name,
      purchaseOrderId: supplierReturnTable.purchaseOrderId,
      purchaseOrderNumber: purchaseOrderTable.number,
      reason: supplierReturnTable.reason,
      supplierRma: supplierReturnTable.supplierRma,
      lineCount,
      shippedAt: supplierReturnTable.shippedAt,
      createdAt: supplierReturnTable.createdAt,
    })
    .from(supplierReturnTable)
    .innerJoin(
      supplierTable,
      eq(supplierTable.id, supplierReturnTable.supplierId),
    )
    .leftJoin(
      purchaseOrderTable,
      eq(purchaseOrderTable.id, supplierReturnTable.purchaseOrderId),
    )
    .where(where)
    .orderBy(desc(supplierReturnTable.createdAt), desc(supplierReturnTable.id))
    .limit(query.limit + 1)
    .offset(query.offset);
  return {
    returns: rows.slice(0, query.limit),
    hasMore: rows.length > query.limit,
  };
}

export async function getReturn(
  workspaceId: string,
  returnId: string,
  hidden: readonly string[],
  /** Purchase prices: the restocking fee is null without them. */
  seesPrices = false,
) {
  const [row] = await db
    .select({
      ret: supplierReturnTable,
      supplierName: supplierTable.name,
      supplierCurrency: supplierTable.currency,
      purchaseOrderNumber: purchaseOrderTable.number,
      orderCurrency: purchaseOrderTable.currency,
      projectId: purchaseOrderTable.projectId,
      siteName: siteTable.name,
      documentNumber: inventoryDocumentTable.number,
      documentStatus: inventoryDocumentTable.status,
    })
    .from(supplierReturnTable)
    .innerJoin(
      supplierTable,
      eq(supplierTable.id, supplierReturnTable.supplierId),
    )
    .innerJoin(siteTable, eq(siteTable.id, supplierReturnTable.siteId))
    .leftJoin(
      purchaseOrderTable,
      eq(purchaseOrderTable.id, supplierReturnTable.purchaseOrderId),
    )
    .leftJoin(
      inventoryDocumentTable,
      eq(inventoryDocumentTable.id, supplierReturnTable.documentId),
    )
    .where(
      and(
        eq(supplierReturnTable.id, returnId),
        eq(supplierReturnTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  if (!row) throw notFound();
  if (row.projectId && hidden.includes(row.projectId)) throw notFound();
  const { ret } = row;
  const lines = await db
    .select()
    .from(supplierReturnLineTable)
    .where(eq(supplierReturnLineTable.returnId, ret.id))
    .orderBy(asc(supplierReturnLineTable.position));
  const items = await itemLabels(
    db,
    workspaceId,
    lines.map((line) => line.itemId),
  );
  const bins = await binCodes(
    db,
    workspaceId,
    lines.flatMap((line) => line.binId ?? []),
  );
  const receipts = new Map(
    (
      await receiptLines(db, workspaceId, {
        lineIds: lines.flatMap((line) => line.receiptLineId ?? []),
      })
    ).map((line) => [line.id, line]),
  );
  const [issue] = ret.qualityIssueId
    ? await db
        .select({
          id: qualityIssueTable.id,
          number: qualityIssueTable.number,
          projectId: qualityIssueTable.projectId,
        })
        .from(qualityIssueTable)
        .where(eq(qualityIssueTable.id, ret.qualityIssueId))
        .limit(1)
    : [];
  const [replacement] = ret.replacementOrderId
    ? await db
        .select({
          id: purchaseOrderTable.id,
          number: purchaseOrderTable.number,
          projectId: purchaseOrderTable.projectId,
        })
        .from(purchaseOrderTable)
        .where(eq(purchaseOrderTable.id, ret.replacementOrderId))
        .limit(1)
    : [];
  const [car] = ret.supplierCarId
    ? await db
        .select({
          id: supplierCarTable.id,
          number: supplierCarTable.number,
          issueId: supplierCarTable.issueId,
          projectId: qualityIssueTable.projectId,
        })
        .from(supplierCarTable)
        .innerJoin(
          qualityIssueTable,
          eq(qualityIssueTable.id, supplierCarTable.issueId),
        )
        .where(eq(supplierCarTable.id, ret.supplierCarId))
        .limit(1)
    : [];
  return {
    id: ret.id,
    number: ret.number,
    status: ret.status,
    supplierId: ret.supplierId,
    supplierName: row.supplierName,
    purchaseOrderId: ret.purchaseOrderId,
    purchaseOrderNumber: row.purchaseOrderNumber ?? null,
    siteId: ret.siteId,
    siteName: row.siteName,
    reason: ret.reason,
    supplierRma: ret.supplierRma,
    notes: ret.notes,
    carrier: ret.carrier,
    trackingNumber: ret.trackingNumber,
    currency: row.orderCurrency ?? row.supplierCurrency,
    restockingFee:
      seesPrices && ret.restockingFee !== null
        ? roundDecimal(ret.restockingFee, 4)
        : null,
    replacementOrder:
      replacement &&
      !(replacement.projectId && hidden.includes(replacement.projectId))
        ? { id: replacement.id, number: replacement.number }
        : null,
    // An NCR of a project the reader can't see is not named.
    ncr:
      issue && !(issue.projectId && hidden.includes(issue.projectId))
        ? { id: issue.id, number: issue.number }
        : null,
    // So is a SCAR raised from such an NCR.
    scar:
      car && !(car.projectId && hidden.includes(car.projectId))
        ? { id: car.id, number: car.number, issueId: car.issueId }
        : null,
    document: ret.documentId
      ? {
          id: ret.documentId,
          number: row.documentNumber ?? "",
          status: row.documentStatus ?? "posted",
        }
      : null,
    shippedAt: ret.shippedAt,
    cancelledAt: ret.cancelledAt,
    createdAt: ret.createdAt,
    lines: lines.map((line) => {
      const item = items.get(line.itemId);
      const receipt = line.receiptLineId
        ? receipts.get(line.receiptLineId)
        : undefined;
      return {
        id: line.id,
        receiptLineId: line.receiptLineId,
        receiptNumber: receipt?.documentNumber ?? null,
        itemId: line.itemId,
        itemNumber: item?.number ?? "",
        itemName: item?.name ?? "",
        unitCode: item?.unitCode ?? null,
        quantity: roundDecimal(line.quantity),
        binId: line.binId,
        binCode: line.binId ? (bins.get(line.binId) ?? null) : null,
        lotCount: line.lots.length,
        reason: line.reason,
      };
    }),
  };
}

// --- replacement order ------------------------------------------------------

/**
 * A draft purchase order that buys a shipped return's goods again: same
 * supplier, currency, project and prices as the order they came from, to
 * the site they left. One per return.
 */
export async function orderReplacement(
  context: PostingContext,
  input: Actor & { returnId: string },
): Promise<{ id: string; number: string }> {
  const { tx } = context;
  const row = await lockReturn(tx, input.workspaceId, input.returnId);
  if (!row) throw notFound();
  if (row.status !== "shipped") {
    throw conflict("Only a shipped return is ordered again");
  }
  if (row.replacementOrderId) {
    const [existing] = await tx
      .select({ number: purchaseOrderTable.number })
      .from(purchaseOrderTable)
      .where(eq(purchaseOrderTable.id, row.replacementOrderId))
      .limit(1);
    if (existing) {
      throw conflict(
        `This return was ordered again already, on ${existing.number}`,
      );
    }
  }
  const lines = await tx
    .select()
    .from(supplierReturnLineTable)
    .where(eq(supplierReturnLineTable.returnId, row.id))
    .orderBy(asc(supplierReturnLineTable.position));
  if (lines.length === 0) throw conflict("The return has no lines");
  const orderLineIds = lines.flatMap((line) => line.purchaseOrderLineId ?? []);
  const orderLines = new Map(
    (orderLineIds.length > 0
      ? await tx
          .select({
            id: purchaseOrderLineTable.id,
            unitId: purchaseOrderLineTable.unitId,
            conversionFactor: purchaseOrderLineTable.conversionFactor,
            unitPrice: purchaseOrderLineTable.unitPrice,
            supplierPartNumber: purchaseOrderLineTable.supplierPartNumber,
          })
          .from(purchaseOrderLineTable)
          .where(inArray(purchaseOrderLineTable.id, orderLineIds))
      : []
    ).map((line) => [line.id, line]),
  );
  const [order] = row.purchaseOrderId
    ? await tx
        .select({
          currency: purchaseOrderTable.currency,
          projectId: purchaseOrderTable.projectId,
        })
        .from(purchaseOrderTable)
        .where(eq(purchaseOrderTable.id, row.purchaseOrderId))
        .limit(1)
    : [];
  const created = await createPurchaseOrder(context, {
    workspaceId: input.workspaceId,
    userId: input.userId,
    supplierId: row.supplierId,
    ...(order ? { currency: order.currency } : {}),
    projectId: order?.projectId ?? null,
    shipToSiteId: row.siteId,
    lines: lines.map((line) => {
      const bought = line.purchaseOrderLineId
        ? orderLines.get(line.purchaseOrderLineId)
        : undefined;
      // The return counts in the item's unit; the order in its purchase unit.
      return bought
        ? {
            itemId: line.itemId,
            supplierPartNumber: bought.supplierPartNumber,
            quantity: roundDecimal(
              divideDecimal(line.quantity, bought.conversionFactor, 12),
              6,
            ),
            unitId: bought.unitId,
            conversionFactor: bought.conversionFactor,
            unitPrice: bought.unitPrice,
          }
        : { itemId: line.itemId, quantity: roundDecimal(line.quantity, 6) };
    }),
  });
  const [saved] = await tx
    .update(supplierReturnTable)
    .set({ replacementOrderId: created.id, updatedAt: new Date() })
    .where(eq(supplierReturnTable.id, row.id))
    .returning();
  if (!saved) throw notFound();
  await history(tx, saved, "replacement_ordered", input.userId, {
    orderNumber: created.number,
  });
  await announce(context, "supplier_return.updated", saved, input.userId);
  return created;
}

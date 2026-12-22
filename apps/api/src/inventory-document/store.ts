import { and, asc, eq, isNull } from "drizzle-orm";
import {
  type Incoterm,
  type InventoryDocumentKind,
  type InventorySourceType,
  inventoryDocumentLineTable,
  inventoryDocumentTable,
  inventoryLedgerTable,
} from "../database/schema";
import { publishEvent } from "../events";
import type { Executor } from "../inventory/catalog";
import { reversedIds } from "../inventory/ledger";
import { recordEvent, takeNextNumber } from "../inventory/platform";
import {
  DOCUMENT_SEQUENCE_KEYS,
  INVENTORY_CHANGED_EVENT,
  STOCK_DOCUMENT_RECORD_TYPE,
} from "../inventory/types";
import type { PostingContext, Transaction } from "../utils/posting";
import { insertLineLots } from "./line-lots";
import type { DocumentRow, LineRow, NewLineRow } from "./lines";
import type { DocumentPurpose, StockDocumentEvent } from "./types";

// Rows, history and events of a stock document: the small reads and writes
// every service here shares.

export async function findDocument(
  executor: Executor,
  workspaceId: string,
  documentId: string,
): Promise<DocumentRow | undefined> {
  const [row] = await executor
    .select()
    .from(inventoryDocumentTable)
    .where(
      and(
        eq(inventoryDocumentTable.id, documentId),
        eq(inventoryDocumentTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  return row;
}

/** The `lock` of a safe posting on a document of the workspace. */
export function lockDocument(workspaceId: string, documentId: string) {
  return async (tx: Transaction): Promise<DocumentRow | undefined> => {
    const [row] = await tx
      .select()
      .from(inventoryDocumentTable)
      .where(
        and(
          eq(inventoryDocumentTable.id, documentId),
          eq(inventoryDocumentTable.workspaceId, workspaceId),
        ),
      )
      .limit(1)
      .for("update");
    return row;
  };
}

export type NewDocument = {
  /** Taken before, when the caller needed its lock first. */
  number?: string;
  workspaceId: string;
  userId: string | null;
  kind: InventoryDocumentKind;
  /** Null only where no stock moves (an order while Inventory is off). */
  siteId: string | null;
  toSiteId?: string | null;
  source?: { type: InventorySourceType; id: string } | null;
  purpose?: DocumentPurpose | null;
  reference?: string | null;
  partnerName?: string | null;
  shippingMethod?: string | null;
  incoterm?: Incoterm | null;
  carrier?: string | null;
  trackingNumber?: string | null;
  notes?: string | null;
  taskId?: string | null;
  importHash?: string | null;
};

const text = (value: string | null | undefined) => value?.trim() || null;

/** Inserts a draft with its lines and its number; nothing is posted. */
export async function insertDocument(
  tx: Transaction,
  input: NewDocument,
  lines: readonly NewLineRow[],
): Promise<{ document: DocumentRow; lines: LineRow[] }> {
  const number =
    input.number ??
    (await takeNextNumber(tx, {
      workspaceId: input.workspaceId,
      sequenceKey: DOCUMENT_SEQUENCE_KEYS[input.kind],
    }));
  const [document] = await tx
    .insert(inventoryDocumentTable)
    .values({
      workspaceId: input.workspaceId,
      number,
      kind: input.kind,
      siteId: input.siteId,
      toSiteId:
        input.kind === "transfer" && input.toSiteId !== input.siteId
          ? (input.toSiteId ?? null)
          : null,
      sourceType: input.source?.type ?? null,
      sourceId: input.source?.id ?? null,
      purpose: input.purpose ?? null,
      reference: text(input.reference),
      partnerName: text(input.partnerName),
      shippingMethod: text(input.shippingMethod),
      incoterm: input.incoterm ?? null,
      carrier: text(input.carrier),
      trackingNumber: text(input.trackingNumber),
      notes: text(input.notes),
      taskId: input.taskId ?? null,
      importHash: input.importHash ?? null,
      createdBy: input.userId,
    })
    .returning();
  if (!document) throw new Error("stock document insert returned nothing");
  const rows = await insertLines(tx, document, lines);
  await writeHistory(tx, document, input.userId, "created", {
    number,
    lines: rows.length,
  });
  return { document, lines: rows };
}

export async function insertLines(
  tx: Transaction,
  document: Pick<DocumentRow, "id" | "workspaceId">,
  lines: readonly NewLineRow[],
): Promise<LineRow[]> {
  if (lines.length === 0) return [];
  const rows = await tx
    .insert(inventoryDocumentLineTable)
    .values(
      lines.map(({ lots: _lots, ...line }) => ({
        ...line,
        workspaceId: document.workspaceId,
        documentId: document.id,
      })),
    )
    .returning();
  // The database gives rows back in the order they were written.
  const lots = await insertLineLots(
    tx,
    document.workspaceId,
    rows.flatMap((row, index) =>
      (lines[index]?.lots ?? []).map((lot) => ({ ...lot, lineId: row.id })),
    ),
  );
  return rows
    .map((row) => ({
      ...row,
      lots: lots.filter((lot) => lot.lineId === row.id),
    }))
    .sort((a, b) => a.position - b.position);
}

export async function setDocument(
  tx: Transaction,
  document: DocumentRow,
  values: Partial<typeof inventoryDocumentTable.$inferInsert>,
): Promise<DocumentRow> {
  const [row] = await tx
    .update(inventoryDocumentTable)
    .set({ ...values, updatedAt: new Date() })
    .where(eq(inventoryDocumentTable.id, document.id))
    .returning();
  return row ?? { ...document, ...values };
}

/** Ledger rows of a document that still count: not reversed, no reversals. */
export async function liveRows(executor: Executor, documentId: string) {
  const rows = await executor
    .select()
    .from(inventoryLedgerTable)
    .where(
      and(
        eq(inventoryLedgerTable.documentId, documentId),
        isNull(inventoryLedgerTable.reversesId),
      ),
    )
    .orderBy(asc(inventoryLedgerTable.entryNumber));
  const reversed = await reversedIds(
    executor,
    rows.map((row) => row.id),
  );
  return rows.filter((row) => !reversed.has(row.id));
}

/** Whether a line ever moved stock, reversed or not. */
export async function everPosted(
  executor: Executor,
  documentId: string,
  lineId: string,
) {
  const [row] = await executor
    .select({ id: inventoryLedgerTable.id })
    .from(inventoryLedgerTable)
    .where(
      and(
        eq(inventoryLedgerTable.documentId, documentId),
        eq(inventoryLedgerTable.documentLineId, lineId),
      ),
    )
    .limit(1);
  return row !== undefined;
}

export type LiveRow = Awaited<ReturnType<typeof liveRows>>[number];

/** One row of the document's history. Never prices. */
export function writeHistory(
  tx: Transaction,
  document: Pick<DocumentRow, "id" | "workspaceId">,
  actorId: string | null,
  action: string,
  changes?: Record<string, unknown>,
) {
  return recordEvent(tx, {
    workspaceId: document.workspaceId,
    recordType: STOCK_DOCUMENT_RECORD_TYPE,
    recordId: document.id,
    action,
    actorId,
    changes: changes ?? null,
  });
}

/** A change that moved no stock: tells open screens to refetch. */
export function changedAfterCommit(
  context: Pick<PostingContext, "afterCommit">,
  workspaceId: string,
) {
  context.afterCommit(() =>
    publishEvent(INVENTORY_CHANGED_EVENT, { workspaceId }),
  );
}

/** Announces what happened to a document: ids only. */
export function announce(
  context: Pick<PostingContext, "afterCommit">,
  event: string,
  document: DocumentRow,
  lines: readonly Pick<LineRow, "itemId">[],
  userId: string | null,
) {
  const data: StockDocumentEvent = {
    workspaceId: document.workspaceId,
    documentId: document.id,
    number: document.number,
    kind: document.kind,
    status: document.status,
    siteId: document.siteId,
    toSiteId: document.toSiteId,
    itemIds: [...new Set(lines.flatMap((line) => line.itemId ?? []))],
    userId,
  };
  context.afterCommit(() => publishEvent(event, data));
}

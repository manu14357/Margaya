import { addDecimal } from "@margaya/apps";
import { and, desc, eq, inArray, type SQL, sql } from "drizzle-orm";
import db from "../database";
import {
  type InventoryEntryType,
  inventoryCountTable,
  inventoryDocumentTable,
  inventoryLedgerTable,
  inventoryReasonTable,
  itemTable,
  lotTable,
  registerItemTable,
  siteTable,
  unitTable,
  userTable,
} from "../database/schema";
import { reversedIds } from "../inventory/ledger";
import type { CellValue } from "../task-export/encoders/cell";
import { decodeCursor, encodeCursor } from "./cursor";
import { subtreeIds } from "./locations";
import { DEFAULT_PAGE, type MovementKind } from "./types";

// The movement list: ledger rows, newest first. Rows never change, so a page
// found by key never shifts while stock moves.

const KIND_ENTRY_TYPES: Record<MovementKind, InventoryEntryType[]> = {
  receipt: ["receipt"],
  shipment: ["shipment"],
  move: ["move_out", "move_in"],
  adjust: ["adjust_in", "adjust_out"],
  count: ["count_in", "count_out"],
  scrap: ["scrap"],
  issue: ["issue", "issue_return"],
  output: ["output"],
  lot: ["lot_out", "lot_in"],
};

export type MovementFilters = {
  workspaceId: string;
  itemId?: string;
  siteId?: string;
  binId?: string;
  lotId?: string;
  kind?: MovementKind;
  from?: string;
  to?: string;
};

function conditionsOf(input: MovementFilters): (SQL | undefined)[] {
  return [
    eq(inventoryLedgerTable.workspaceId, input.workspaceId),
    input.itemId ? eq(inventoryLedgerTable.itemId, input.itemId) : undefined,
    input.siteId ? eq(inventoryLedgerTable.siteId, input.siteId) : undefined,
    input.binId
      ? sql`${inventoryLedgerTable.binId} in ${subtreeIds(input.binId)}`
      : undefined,
    input.lotId ? eq(inventoryLedgerTable.lotId, input.lotId) : undefined,
    input.kind
      ? inArray(inventoryLedgerTable.entryType, KIND_ENTRY_TYPES[input.kind])
      : undefined,
    input.from
      ? sql`${inventoryLedgerTable.postingDate} >= ${input.from}::date`
      : undefined,
    input.to
      ? sql`${inventoryLedgerTable.postingDate} <= ${input.to}::date`
      : undefined,
  ];
}

export async function listMovements(
  input: MovementFilters & { cursor?: string; limit?: number },
) {
  const limit = input.limit ?? DEFAULT_PAGE;
  const after = input.cursor ? decodeCursor(input.cursor, 2) : null;
  const rows = await db
    .select({
      id: inventoryLedgerTable.id,
      entryNumber: inventoryLedgerTable.entryNumber,
      postingDate: inventoryLedgerTable.postingDate,
      createdAt: inventoryLedgerTable.createdAt,
      // A JS date drops the microseconds the order depends on.
      createdAtKey: sql<string>`${inventoryLedgerTable.createdAt}::text`,
      entryType: inventoryLedgerTable.entryType,
      quantity: inventoryLedgerTable.quantity,
      comment: inventoryLedgerTable.comment,
      reversesId: inventoryLedgerTable.reversesId,
      itemId: itemTable.id,
      itemNumber: itemTable.number,
      itemRevision: itemTable.revision,
      itemName: itemTable.name,
      unitCode: unitTable.code,
      siteId: siteTable.id,
      siteCode: siteTable.code,
      siteName: siteTable.name,
      binId: registerItemTable.id,
      binCode: registerItemTable.code,
      lotId: lotTable.id,
      lotNumber: lotTable.number,
      documentId: inventoryDocumentTable.id,
      documentNumber: inventoryDocumentTable.number,
      documentKind: inventoryDocumentTable.kind,
      countId: inventoryCountTable.id,
      countNumber: inventoryCountTable.number,
      reason: inventoryReasonTable.name,
      userId: userTable.id,
      userName: userTable.name,
    })
    .from(inventoryLedgerTable)
    .innerJoin(itemTable, eq(itemTable.id, inventoryLedgerTable.itemId))
    .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
    .innerJoin(siteTable, eq(siteTable.id, inventoryLedgerTable.siteId))
    .leftJoin(
      registerItemTable,
      eq(registerItemTable.id, inventoryLedgerTable.binId),
    )
    .leftJoin(lotTable, eq(lotTable.id, inventoryLedgerTable.lotId))
    .leftJoin(
      inventoryDocumentTable,
      eq(inventoryDocumentTable.id, inventoryLedgerTable.documentId),
    )
    .leftJoin(
      inventoryCountTable,
      eq(inventoryCountTable.id, inventoryLedgerTable.countId),
    )
    .leftJoin(
      inventoryReasonTable,
      eq(inventoryReasonTable.id, inventoryLedgerTable.reasonId),
    )
    .leftJoin(userTable, eq(userTable.id, inventoryLedgerTable.createdBy))
    .where(
      and(
        ...conditionsOf(input),
        after
          ? sql`(${inventoryLedgerTable.createdAt}, ${inventoryLedgerTable.entryNumber}) < (${after[0]}::timestamptz, ${after[1]}::bigint)`
          : undefined,
      ),
    )
    .orderBy(
      desc(inventoryLedgerTable.createdAt),
      desc(inventoryLedgerTable.entryNumber),
    )
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const reversed = await reversedIds(
    db,
    page.map((row) => row.id),
  );
  const last = page.at(-1);
  return {
    movements: page.map((row) => ({
      id: row.id,
      entryNumber: row.entryNumber,
      postingDate: row.postingDate,
      createdAt: row.createdAt,
      entryType: row.entryType,
      quantity: addDecimal(row.quantity, "0"),
      item: {
        id: row.itemId,
        number: row.itemNumber,
        revision: row.itemRevision,
        name: row.itemName,
        unitCode: row.unitCode,
      },
      site: { id: row.siteId, code: row.siteCode, name: row.siteName },
      bin: row.binId ? { id: row.binId, code: row.binCode ?? "" } : null,
      lot: row.lotId ? { id: row.lotId, number: row.lotNumber ?? "" } : null,
      document: row.documentId
        ? {
            id: row.documentId,
            number: row.documentNumber ?? "",
            kind: row.documentKind ?? "",
          }
        : null,
      count: row.countId
        ? { id: row.countId, number: row.countNumber ?? "" }
        : null,
      reason: row.reason,
      comment: row.comment,
      user: row.userId ? { id: row.userId, name: row.userName ?? "" } : null,
      reversal: row.reversesId !== null,
      reversed: reversed.has(row.id),
    })),
    nextCursor:
      rows.length > limit && last
        ? encodeCursor([last.createdAtKey, String(last.entryNumber)])
        : null,
  };
}

export const MOVEMENT_CSV_HEADERS = [
  "posting_date",
  "recorded_at",
  "entry_number",
  "type",
  "item",
  "revision",
  "name",
  "quantity",
  "unit",
  "site",
  "location",
  "lot",
  "document",
  "count",
  "reason",
  "comment",
  "user",
  "reversal",
] as const;

const EXPORT_PAGE = 1_000;

/** A number cell, unless that would lose a digit: a text cell keeps "-5". */
export const numberCell = (value: string): CellValue =>
  addDecimal(value, "0") === String(Number(value)) ? Number(value) : value;

/** The filtered movements as CSV cells, read page by page up to `max`. */
export async function exportMovements(
  input: MovementFilters,
  max: number,
): Promise<{ rows: CellValue[][]; truncated: boolean }> {
  const rows: CellValue[][] = [];
  let cursor: string | undefined;
  do {
    const page = await listMovements({
      ...input,
      cursor,
      limit: Math.min(EXPORT_PAGE, max - rows.length),
    });
    for (const row of page.movements) {
      rows.push([
        row.postingDate,
        row.createdAt.toISOString(),
        row.entryNumber,
        row.entryType,
        row.item.number,
        row.item.revision,
        row.item.name,
        numberCell(row.quantity),
        row.item.unitCode,
        row.site.code,
        row.bin?.code ?? "",
        row.lot?.number ?? "",
        row.document?.number ?? "",
        row.count?.number ?? "",
        row.reason ?? "",
        row.comment ?? "",
        row.user?.name ?? "",
        row.reversal ? "yes" : "",
      ]);
    }
    cursor = page.nextCursor ?? undefined;
  } while (cursor && rows.length < max);
  return { rows, truncated: Boolean(cursor) };
}

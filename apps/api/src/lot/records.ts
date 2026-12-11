import { and, desc, eq, ilike, inArray, or, type SQL, sql } from "drizzle-orm";
import {
  type AppRecordSummary,
  registerAppRecordType,
} from "../app-record/registry";
import db from "../database";
import { itemTable, lotRecallTable, lotTable } from "../database/schema";
import { stockItemLabel } from "../inventory/catalog";
import { escapeLikePattern } from "../search/like-pattern";
import { LOT_RECORD_TYPE, LOTS_APP_KEY, RECALL_RECORD_TYPE } from "./types";

// Lots and recalls for the shared services: history, files, task links,
// search, favourites and the scan lookup. Neither belongs to a project:
// whoever reads lots reads them all.

const selectLots = (workspaceId: string, where: SQL | undefined) =>
  db
    .select({
      id: lotTable.id,
      number: lotTable.number,
      status: lotTable.status,
      createdAt: lotTable.createdAt,
      itemNumber: itemTable.number,
      itemRevision: itemTable.revision,
      itemName: itemTable.name,
    })
    .from(lotTable)
    .innerJoin(itemTable, eq(itemTable.id, lotTable.itemId))
    .where(and(eq(lotTable.workspaceId, workspaceId), where));

export const lotPath = (id: string) => `lots/lot/${id}`;
export const recallPath = (id: string) => `lots/recalls/${id}`;

const lotSummary = (
  row: Awaited<ReturnType<typeof selectLots>>[number],
): AppRecordSummary => ({
  id: row.id,
  number: row.number,
  title: `${stockItemLabel({ number: row.itemNumber, revision: row.itemRevision })} ${row.itemName}`,
  status: row.status,
  path: lotPath(row.id),
  createdAt: row.createdAt,
});

const limitOf = (limit: number) => Math.min(Math.max(limit, 1), 50);

registerAppRecordType({
  type: LOT_RECORD_TYPE,
  appKey: LOTS_APP_KEY,
  icon: "barcode",
  permissions: { read: { lot: ["read"] }, update: { lot: ["update"] } },
  load: async (workspaceId, ids) => {
    if (ids.length === 0) return new Map();
    const rows = await selectLots(workspaceId, inArray(lotTable.id, [...ids]));
    return new Map(rows.map((row) => [row.id, lotSummary(row)]));
  },
  // The same number may be on two items: the scan then asks which one.
  findByNumber: async (workspaceId, code) => {
    const rows = await selectLots(
      workspaceId,
      sql`lower(${lotTable.number}) = lower(${code})`,
    ).limit(10);
    return rows.map((row) => row.id);
  },
  search: async (workspaceId, text, limit) => {
    const pattern = `%${escapeLikePattern(text)}%`;
    const rows = await selectLots(
      workspaceId,
      or(ilike(lotTable.number, pattern), ilike(lotTable.supplierLot, pattern)),
    )
      .orderBy(
        desc(sql`lower(${lotTable.number}) = lower(${text})`),
        desc(lotTable.createdAt),
      )
      .limit(limitOf(limit));
    return rows.map(lotSummary);
  },
});

const selectRecalls = (workspaceId: string, where: SQL | undefined) =>
  db
    .select({
      id: lotRecallTable.id,
      number: lotRecallTable.number,
      title: lotRecallTable.title,
      status: lotRecallTable.status,
      createdAt: lotRecallTable.createdAt,
    })
    .from(lotRecallTable)
    .where(and(eq(lotRecallTable.workspaceId, workspaceId), where));

const recallSummary = (
  row: Awaited<ReturnType<typeof selectRecalls>>[number],
): AppRecordSummary => ({
  ...row,
  path: recallPath(row.id),
  archived: row.status === "closed",
});

registerAppRecordType({
  type: RECALL_RECORD_TYPE,
  appKey: LOTS_APP_KEY,
  icon: "megaphone",
  permissions: { read: { lot: ["read"] }, update: { lot: ["recall"] } },
  load: async (workspaceId, ids) => {
    if (ids.length === 0) return new Map();
    const rows = await selectRecalls(
      workspaceId,
      inArray(lotRecallTable.id, [...ids]),
    );
    return new Map(rows.map((row) => [row.id, recallSummary(row)]));
  },
  findByNumber: async (workspaceId, code) => {
    const rows = await selectRecalls(
      workspaceId,
      sql`lower(${lotRecallTable.number}) = lower(${code})`,
    ).limit(5);
    return rows.map((row) => row.id);
  },
  search: async (workspaceId, text, limit) => {
    const pattern = `%${escapeLikePattern(text)}%`;
    const rows = await selectRecalls(
      workspaceId,
      or(
        ilike(lotRecallTable.number, pattern),
        ilike(lotRecallTable.title, pattern),
      ),
    )
      .orderBy(desc(lotRecallTable.createdAt))
      .limit(limitOf(limit));
    return rows.map(recallSummary);
  },
});

import { and, eq, inArray, sql } from "drizzle-orm";
import { numberedRecordQueries } from "../app-record/numbered-queries";
import {
  type AppRecordSummary,
  registerAppRecordType,
} from "../app-record/registry";
import db from "../database";
import { changeRequestTable, itemTable } from "../database/schema";
import { FROZEN_CHANGE_STAGES } from "../item-method/lock";
import { exportItemRows, ITEM_CSV_COLUMNS } from "./csv";
import { engineeringGuarded } from "./items";
import { getItemSettings } from "./settings";
import { ITEM_RECORD_TYPE, ITEMS_APP_KEY } from "./types";

// Items in the shared services: task links, history, search, favourites,
// scan lookup, record files and the CSV export of the list. Items are
// workspace records (no project), so every member with item:read sees them.
// Summaries carry the number, name and revision status only; never costs.

const queries = numberedRecordQueries({
  table: itemTable,
  columns: {
    id: itemTable.id,
    workspaceId: itemTable.workspaceId,
    number: itemTable.number,
    title: itemTable.name,
    status: itemTable.revisionStatus,
    createdAt: itemTable.createdAt,
  },
  path: (id) => `items/item/${id}`,
  archived: (row) => row.status === "obsolete",
});

/**
 * A scanned or typed number opens its current revision: every revision
 * shares the number, so the others would only make the lookup ambiguous.
 */
async function findCurrentByNumber(workspaceId: string, code: string) {
  const rows = await db
    .select({ id: itemTable.id })
    .from(itemTable)
    .where(
      and(
        eq(itemTable.workspaceId, workspaceId),
        sql`lower(${itemTable.number}) = lower(${code})`,
        eq(itemTable.isCurrentRevision, true),
      ),
    )
    .limit(5);
  return rows.map((row) => row.id);
}

/** Search lists the current revision of each number only. */
async function searchCurrent(
  workspaceId: string,
  text: string,
  limit: number,
): Promise<AppRecordSummary[]> {
  const found = await queries.search(
    workspaceId,
    text,
    Math.min(limit * 3, 50),
  );
  if (found.length === 0) return found;
  const current = new Set(
    (
      await db
        .select({ id: itemTable.id })
        .from(itemTable)
        .where(
          and(
            inArray(
              itemTable.id,
              found.map((summary) => summary.id),
            ),
            eq(itemTable.isCurrentRevision, true),
          ),
        )
    ).map((row) => row.id),
  );
  return found.filter((summary) => current.has(summary.id)).slice(0, limit);
}

/**
 * Same rule as the item's engineering fields: under release control
 * "enforce", a released or obsolete revision's files and fields are locked
 * (change them through a new revision or a change request). A draft a change
 * request made is locked with it in review and approved: reviewers approve
 * its drawings too, not only its fields and method.
 */
async function canEditItem(
  viewer: { workspaceId: string },
  recordId: string,
): Promise<boolean> {
  const [item] = await db
    .select({
      revisionStatus: itemTable.revisionStatus,
      changeStage: changeRequestTable.stage,
    })
    .from(itemTable)
    .leftJoin(
      changeRequestTable,
      eq(changeRequestTable.id, itemTable.createdByChangeId),
    )
    .where(
      and(
        eq(itemTable.id, recordId),
        eq(itemTable.workspaceId, viewer.workspaceId),
      ),
    )
    .limit(1);
  if (!item) return true;
  if (
    (FROZEN_CHANGE_STAGES as readonly string[]).includes(item.changeStage ?? "")
  ) {
    return false;
  }
  if (!engineeringGuarded(item)) return true;
  const settings = await getItemSettings(viewer.workspaceId);
  return settings.releaseControl !== "enforce";
}

registerAppRecordType({
  type: ITEM_RECORD_TYPE,
  appKey: ITEMS_APP_KEY,
  icon: "package",
  permissions: {
    read: { item: ["read"] },
    update: { item: ["update"] },
  },
  load: queries.load,
  canEdit: canEditItem,
  findByNumber: findCurrentByNumber,
  search: searchCurrent,
  exportList: {
    columns: ITEM_CSV_COLUMNS,
    fileName: "items",
    // Items have no project, so the viewer's hidden projects change nothing.
    rows: (workspaceId, query, limit) =>
      exportItemRows(workspaceId, query, limit),
  },
});

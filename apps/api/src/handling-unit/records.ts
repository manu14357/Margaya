import { and, desc, eq, ilike, inArray, type SQL, sql } from "drizzle-orm";
import {
  type AppRecordSummary,
  registerAppRecordType,
} from "../app-record/registry";
import db from "../database";
import { handlingUnitTable } from "../database/schema";
import { INVENTORY_APP_KEY } from "../inventory/types";
import { registerLabelSource } from "../printing/label-data";
import { escapeLikePattern } from "../search/like-pattern";
import { labelFields } from "./service";
import "./subscribers";
import { HANDLING_UNIT_RECORD_TYPE } from "./types";

// Handling units for the shared record services (history, files, search,
// the scan lookup) and the label designer. A unit belongs to no project:
// stock:read alone decides who sees it.

const selectUnits = (workspaceId: string, where: SQL | undefined) =>
  db
    .select({
      id: handlingUnitTable.id,
      number: handlingUnitTable.number,
      kind: handlingUnitTable.kind,
      status: handlingUnitTable.status,
      createdAt: handlingUnitTable.createdAt,
    })
    .from(handlingUnitTable)
    .where(and(eq(handlingUnitTable.workspaceId, workspaceId), where))
    .$dynamic();

const summary = (
  row: Awaited<ReturnType<typeof selectUnits>>[number],
): AppRecordSummary => ({
  id: row.id,
  number: row.number,
  title: row.number,
  status: row.status,
  path: `inventory/units/${row.id}`,
  archived: false,
  createdAt: row.createdAt,
});

registerAppRecordType({
  type: HANDLING_UNIT_RECORD_TYPE,
  appKey: INVENTORY_APP_KEY,
  icon: "package",
  permissions: {
    read: { stock: ["read"] },
    update: { stock: ["move"] },
  },
  load: async (workspaceId, ids) => {
    if (ids.length === 0) return new Map();
    const rows = await selectUnits(
      workspaceId,
      inArray(handlingUnitTable.id, [...ids]),
    );
    return new Map(rows.map((row) => [row.id, summary(row)]));
  },
  // Scanning a label finds its unit; a scanner may add the "00" prefix.
  findByNumber: async (workspaceId, code) => {
    const text = code.trim().replace(/^\(?00\)?(?=\d{18}$)/, "");
    const rows = await selectUnits(
      workspaceId,
      sql`${handlingUnitTable.number} = ${text}`,
    ).limit(5);
    return rows.map((row) => row.id);
  },
  search: async (workspaceId, text, limit) => {
    const rows = await selectUnits(
      workspaceId,
      ilike(handlingUnitTable.number, `%${escapeLikePattern(text)}%`),
    )
      .orderBy(desc(handlingUnitTable.createdAt))
      .limit(Math.min(Math.max(limit, 1), 50));
    return rows.map(summary);
  },
});

registerLabelSource("handling_unit", {
  recordType: HANDLING_UNIT_RECORD_TYPE,
  load: async (workspaceId, recordId) => {
    const fields = await labelFields(workspaceId, recordId);
    if (!fields) return null;
    return {
      label: fields.number,
      fields: {
        number: fields.number,
        type: fields.kind,
        contents: fields.contents,
        destination: fields.destination,
      },
    };
  },
});

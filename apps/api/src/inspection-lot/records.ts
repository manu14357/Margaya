import { and, desc, eq, ilike, inArray, or, type SQL, sql } from "drizzle-orm";
import {
  type AppRecordSummary,
  registerAppRecordType,
} from "../app-record/registry";
import db from "../database";
import { inspectionLotTable } from "../database/schema";
import { INSPECTION_LOT_RECORD_TYPE } from "../inspection-plan/types";
import { escapeLikePattern } from "../search/like-pattern";
import { inspectionReportDocument } from "./pdf";
import { lotProject } from "./project";

// Inspection lots as app records: history, search, scan lookup, task links
// and the inspection report PDF. A lot belongs to the project of its
// work or purchase order, so it stays hidden from whoever can't see it.

type Row = typeof inspectionLotTable.$inferSelect;

function summary(row: Row, projectId: string | null): AppRecordSummary {
  return {
    id: row.id,
    number: row.number,
    title: row.reference ? `${row.number} · ${row.reference}` : row.number,
    status: row.status,
    path: `quality/lots/${row.id}`,
    archived: row.status === "cancelled",
    createdAt: row.createdAt,
    projectId,
  };
}

const select = (where: SQL | undefined) =>
  db
    .select({ lot: inspectionLotTable, projectId: lotProject })
    .from(inspectionLotTable)
    .where(where);

registerAppRecordType({
  type: INSPECTION_LOT_RECORD_TYPE,
  appKey: "quality",
  permissions: {
    read: { inspection_plan: ["read"] },
    update: { quality_issue: ["update"] },
  },
  load: async (workspaceId, ids) => {
    if (ids.length === 0) return new Map();
    const rows = await select(
      and(
        eq(inspectionLotTable.workspaceId, workspaceId),
        inArray(inspectionLotTable.id, [...ids]),
      ),
    );
    return new Map(
      rows.map((row) => [row.lot.id, summary(row.lot, row.projectId)]),
    );
  },
  findByNumber: async (workspaceId, code) => {
    const rows = await select(
      and(
        eq(inspectionLotTable.workspaceId, workspaceId),
        sql`lower(${inspectionLotTable.number}) = lower(${code})`,
      ),
    ).limit(1);
    return rows.map((row) => row.lot.id);
  },
  search: async (workspaceId, text, limit) => {
    const pattern = `%${escapeLikePattern(text)}%`;
    const rows = await select(
      and(
        eq(inspectionLotTable.workspaceId, workspaceId),
        or(
          ilike(inspectionLotTable.number, pattern),
          ilike(inspectionLotTable.reference, pattern),
        ),
      ),
    )
      .orderBy(desc(inspectionLotTable.createdAt))
      .limit(Math.min(Math.max(limit, 1), 50));
    return rows.map((row) => summary(row.lot, row.projectId));
  },
  pdfDocuments: [inspectionReportDocument],
});

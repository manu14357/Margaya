import { and, desc, eq, ilike, inArray, or, type SQL, sql } from "drizzle-orm";
import {
  type AppRecordSummary,
  registerAppRecordType,
} from "../app-record/registry";
import db from "../database";
import { inspectionPlanTable } from "../database/schema";
import { escapeLikePattern } from "../search/like-pattern";
import { INSPECTION_PLAN_RECORD_TYPE } from "./types";

// Inspection plans as app records: history, search, scan lookup and task
// links. Plans are workspace records (no project), read with
// inspection_plan:read.

type Row = typeof inspectionPlanTable.$inferSelect;

function summary(row: Row): AppRecordSummary {
  return {
    id: row.id,
    number: row.number,
    title: row.name,
    status: row.status,
    path: `quality/plans/${row.id}`,
    archived: row.status === "archived",
    createdAt: row.createdAt,
  };
}

const select = (where: SQL | undefined) =>
  db.select().from(inspectionPlanTable).where(where);

registerAppRecordType({
  type: INSPECTION_PLAN_RECORD_TYPE,
  appKey: "quality",
  permissions: {
    read: { inspection_plan: ["read"] },
    update: { inspection_plan: ["update"] },
  },
  load: async (workspaceId, ids) => {
    if (ids.length === 0) return new Map();
    const rows = await select(
      and(
        eq(inspectionPlanTable.workspaceId, workspaceId),
        inArray(inspectionPlanTable.id, [...ids]),
      ),
    );
    return new Map(rows.map((row) => [row.id, summary(row)]));
  },
  findByNumber: async (workspaceId, code) => {
    // The number names the family: its active revision first, else the
    // newest.
    const rows = await select(
      and(
        eq(inspectionPlanTable.workspaceId, workspaceId),
        sql`lower(${inspectionPlanTable.number}) = lower(${code})`,
      ),
    )
      .orderBy(
        desc(sql`${inspectionPlanTable.status} = 'active'`),
        desc(inspectionPlanTable.revision),
      )
      .limit(1);
    return rows.map((row) => row.id);
  },
  search: async (workspaceId, text, limit) => {
    const pattern = `%${escapeLikePattern(text)}%`;
    const rows = await select(
      and(
        eq(inspectionPlanTable.workspaceId, workspaceId),
        inArray(inspectionPlanTable.status, ["draft", "active"]),
        or(
          ilike(inspectionPlanTable.number, pattern),
          ilike(inspectionPlanTable.name, pattern),
        ),
      ),
    )
      .orderBy(desc(inspectionPlanTable.createdAt))
      .limit(Math.min(Math.max(limit, 1), 50));
    return rows.map(summary);
  },
});

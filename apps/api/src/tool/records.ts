import { and, desc, eq, ilike, inArray, or, type SQL, sql } from "drizzle-orm";
import {
  type AppRecordSummary,
  registerAppRecordType,
} from "../app-record/registry";
import db from "../database";
import { toolTable } from "../database/schema";
import { MAINTENANCE_APP_KEY } from "../maintenance/types";
import { escapeLikePattern } from "../search/like-pattern";
import { TOOL_RECORD_TYPE } from "./types";

// Tools for the shared services: search, history, favourites, scan lookup
// by number or serial. Display text only.

const SEARCH_MAX = 50;

const selectTools = (workspaceId: string, where: SQL | undefined) =>
  db
    .select({
      id: toolTable.id,
      number: toolTable.number,
      name: toolTable.name,
      status: toolTable.status,
      createdAt: toolTable.createdAt,
    })
    .from(toolTable)
    .where(and(eq(toolTable.workspaceId, workspaceId), where));

const summary = (
  row: Awaited<ReturnType<typeof selectTools>>[number],
): AppRecordSummary => ({
  id: row.id,
  number: row.number,
  title: row.name,
  status: row.status,
  path: `maintenance/tools/${row.id}`,
  archived: row.status === "retired",
  createdAt: row.createdAt,
});

registerAppRecordType({
  type: TOOL_RECORD_TYPE,
  appKey: MAINTENANCE_APP_KEY,
  permissions: { read: { tool: ["read"] }, update: { tool: ["update"] } },
  load: async (workspaceId, ids) => {
    if (ids.length === 0) return new Map();
    const rows = await selectTools(
      workspaceId,
      inArray(toolTable.id, [...ids]),
    );
    return new Map(rows.map((row) => [row.id, summary(row)]));
  },
  findByNumber: async (workspaceId, code) => {
    const rows = await selectTools(
      workspaceId,
      or(
        sql`lower(${toolTable.number}) = lower(${code})`,
        sql`lower(${toolTable.serialNumber}) = lower(${code})`,
      ),
    ).limit(5);
    return rows.map((row) => row.id);
  },
  search: async (workspaceId, text, limit) => {
    const pattern = `%${escapeLikePattern(text)}%`;
    const rows = await selectTools(
      workspaceId,
      or(
        ilike(toolTable.name, pattern),
        ilike(toolTable.number, pattern),
        ilike(toolTable.serialNumber, pattern),
      ),
    )
      .orderBy(
        desc(sql`lower(${toolTable.number}) = lower(${text})`),
        toolTable.name,
      )
      .limit(Math.min(Math.max(limit, 1), SEARCH_MAX));
    return rows.map(summary);
  },
});

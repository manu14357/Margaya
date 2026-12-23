import { and, desc, eq, ilike, inArray, or, type SQL, sql } from "drizzle-orm";
import {
  type AppRecordSummary,
  registerAppRecordType,
} from "../app-record/registry";
import db from "../database";
import { drawingTable, itemFileMetaTable } from "../database/schema";
import { canReadFile, memberRole } from "../record-file/service";
import { escapeLikePattern } from "../search/like-pattern";
import { newestRevision } from "./service";
import { DRAWING_RECORD_TYPE } from "./types";

// Drawings as app records: their file, history, search, scan lookup and task
// links. One whose file the viewer may not open is hidden like the file.

type Row = typeof drawingTable.$inferSelect;

const summary = (row: Row): AppRecordSummary => ({
  id: row.id,
  number: row.number,
  title: row.title,
  status: null,
  path: `quality/drawings/${row.id}`,
  createdAt: row.createdAt,
});

const select = (where: SQL | undefined) =>
  db.select().from(drawingTable).where(where);

registerAppRecordType({
  type: DRAWING_RECORD_TYPE,
  appKey: "quality",
  permissions: {
    read: { inspection_plan: ["read"] },
    update: { inspection_plan: ["update"] },
  },
  load: async (workspaceId, ids) => {
    if (ids.length === 0) return new Map();
    const rows = await select(
      and(
        eq(drawingTable.workspaceId, workspaceId),
        inArray(drawingTable.id, [...ids]),
      ),
    );
    return new Map(rows.map((row) => [row.id, summary(row)]));
  },
  // The number names every revision: the newest is the one to open.
  findByNumber: async (workspaceId, code) => {
    const rows = await select(
      and(
        eq(drawingTable.workspaceId, workspaceId),
        sql`lower(${drawingTable.number}) = lower(${code})`,
      ),
    )
      .orderBy(desc(drawingTable.revision))
      .limit(1);
    return rows.map((row) => row.id);
  },
  search: async (workspaceId, text, limit) => {
    const pattern = `%${escapeLikePattern(text)}%`;
    const rows = await select(
      and(
        eq(drawingTable.workspaceId, workspaceId),
        newestRevision,
        or(
          ilike(drawingTable.number, pattern),
          ilike(drawingTable.title, pattern),
        ),
      ),
    )
      .orderBy(desc(drawingTable.createdAt))
      .limit(Math.min(Math.max(limit, 1), 50));
    return rows.map(summary);
  },
  canView: async (viewer, ids) => {
    const rows = await db
      .select({
        id: drawingTable.id,
        readRoles: itemFileMetaTable.readRoles,
        writeRoles: itemFileMetaTable.writeRoles,
      })
      .from(drawingTable)
      .leftJoin(
        itemFileMetaTable,
        eq(itemFileMetaTable.fileId, drawingTable.fileId),
      )
      .where(
        and(
          eq(drawingTable.workspaceId, viewer.workspaceId),
          inArray(drawingTable.id, [...ids]),
        ),
      );
    if (rows.every((row) => !row.readRoles)) return new Set(ids);
    const role = await memberRole(viewer.userId, viewer.workspaceId);
    return new Set(
      rows.filter((row) => canReadFile(row, role)).map((row) => row.id),
    );
  },
  // Plans point at older revisions: those stay as they are.
  canEdit: async (_viewer, recordId) => {
    const [row] = await db
      .select({ id: drawingTable.id })
      .from(drawingTable)
      .where(and(eq(drawingTable.id, recordId), newestRevision))
      .limit(1);
    return Boolean(row);
  },
  fileInUse: async (reader, recordId, fileId) => {
    const [row] = await reader
      .select({ fileId: drawingTable.fileId })
      .from(drawingTable)
      .where(eq(drawingTable.id, recordId))
      .limit(1);
    return row?.fileId === fileId;
  },
});

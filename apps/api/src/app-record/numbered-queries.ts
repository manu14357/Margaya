import {
  and,
  asc,
  desc,
  eq,
  ilike,
  inArray,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import type { AnyPgColumn, PgTable } from "drizzle-orm/pg-core";
import db from "../database";
import { escapeLikePattern } from "../search/like-pattern";
import type { AppRecordSummary } from "./registry";

// The usual `load`, `findByNumber` and `search` for a record table with a
// readable number and a title, so an app's registration stays short:
//
//   registerAppRecordType({
//     type: "maintenance_order",
//     appKey: "maintenance",
//     permissions: { ... },
//     ...numberedRecordQueries({
//       table: maintenanceOrderTable,
//       columns: {
//         id: maintenanceOrderTable.id,
//         workspaceId: maintenanceOrderTable.workspaceId,
//         number: maintenanceOrderTable.number,
//         title: maintenanceOrderTable.title,
//         status: maintenanceOrderTable.status,
//         createdAt: maintenanceOrderTable.createdAt,
//       },
//       // A record tied to a project: hidden from people who can't see it.
//       projectId: maintenanceOrderTable.projectId,
//       path: (id) => `maintenance/orders/${id}`,
//       archived: (row) => row.status === "cancelled",
//     }),
//   });

type Columns = {
  id: AnyPgColumn;
  workspaceId: AnyPgColumn;
  number: AnyPgColumn;
  title: AnyPgColumn;
  status?: AnyPgColumn;
  createdAt?: AnyPgColumn;
  /** The record's project, when it can have one (see registry.ts). */
  projectId?: AnyPgColumn;
};

type Row = {
  id: string;
  number: string | null;
  title: string;
  status: string | null;
  createdAt: Date | null;
  projectId: string | null;
};

export function numberedRecordQueries(options: {
  table: PgTable;
  columns: Columns;
  path: (id: string) => string;
  archived?: (row: Row) => boolean;
  /** Extra condition, for example leaving out soft-deleted rows. */
  where?: SQL;
}) {
  const { table, columns } = options;
  const selection = {
    id: sql<string>`${columns.id}`,
    number: sql<string | null>`${columns.number}`,
    title: sql<string>`${columns.title}`,
    status: columns.status
      ? sql<string | null>`${columns.status}`
      : sql<string | null>`null`,
    createdAt: columns.createdAt
      ? sql<Date | null>`${columns.createdAt}`.mapWith(
          (value: string | Date | null) =>
            value === null ? null : new Date(value),
        )
      : sql<Date | null>`null`,
    projectId: columns.projectId
      ? sql<string | null>`${columns.projectId}`
      : sql<string | null>`null`,
  };
  const toSummary = (row: Row): AppRecordSummary => ({
    id: row.id,
    number: row.number,
    title: row.title,
    status: row.status,
    path: options.path(row.id),
    archived: options.archived?.(row) ?? false,
    ...(row.createdAt ? { createdAt: row.createdAt } : {}),
    projectId: row.projectId,
  });

  return {
    load: async (workspaceId: string, ids: readonly string[]) => {
      if (ids.length === 0) return new Map<string, AppRecordSummary>();
      const rows = (await db
        .select(selection)
        .from(table)
        .where(
          and(
            eq(columns.workspaceId, workspaceId),
            inArray(columns.id, [...ids]),
            options.where,
          ),
        )) as Row[];
      return new Map(rows.map((row) => [row.id, toSummary(row)]));
    },
    findByNumber: async (workspaceId: string, code: string) => {
      const rows = (await db
        .select({ id: selection.id })
        .from(table)
        .where(
          and(
            eq(columns.workspaceId, workspaceId),
            sql`lower(${columns.number}) = lower(${code})`,
            options.where,
          ),
        )
        .limit(5)) as { id: string }[];
      return rows.map((row) => row.id);
    },
    search: async (workspaceId: string, text: string, limit: number) => {
      const pattern = `%${escapeLikePattern(text)}%`;
      const rows = (await db
        .select(selection)
        .from(table)
        .where(
          and(
            eq(columns.workspaceId, workspaceId),
            or(ilike(columns.number, pattern), ilike(columns.title, pattern)),
            options.where,
          ),
        )
        .orderBy(
          // Exact number first, then number prefix, then newest.
          desc(sql`lower(${columns.number}) = lower(${text})`),
          desc(sql`${columns.number} ilike ${`${escapeLikePattern(text)}%`}`),
          columns.createdAt ? desc(columns.createdAt) : asc(columns.id),
        )
        .limit(Math.min(Math.max(limit, 1), 50))) as Row[];
      return rows.map(toSummary);
    },
  };
}

import { and, desc, eq, inArray, type SQL, sql } from "drizzle-orm";
import { pickListFilters } from "../app-record/export-filters";
import {
  type AppRecordSummary,
  registerAppRecordType,
} from "../app-record/registry";
import db from "../database";
import { customerTable, serviceReturnTable } from "../database/schema";
import { escapeLikePattern } from "../search/like-pattern";
import { SERVICE_APP_KEY, SERVICE_RETURN_RECORD_TYPE } from "../service/types";
import { returnsToExport } from "./queries";
import { listReturnsFilters } from "./schema";
import { isOpenReturn } from "./status";

// Returns in the shared services: history, files, task links, search,
// favourites, the scan lookup and the CSV export. A return belongs to the
// workspace, not to a project.

const selectReturns = (workspaceId: string, where: SQL | undefined) =>
  db
    .select({
      id: serviceReturnTable.id,
      number: serviceReturnTable.number,
      reference: serviceReturnTable.reference,
      status: serviceReturnTable.status,
      createdAt: serviceReturnTable.createdAt,
      customer: customerTable.name,
    })
    .from(serviceReturnTable)
    .innerJoin(
      customerTable,
      eq(customerTable.id, serviceReturnTable.customerId),
    )
    .where(and(eq(serviceReturnTable.workspaceId, workspaceId), where));

const summaryOf = (
  row: Awaited<ReturnType<typeof selectReturns>>[number],
): AppRecordSummary => ({
  id: row.id,
  number: row.number,
  title: row.reference ? `${row.customer} · ${row.reference}` : row.customer,
  status: row.status,
  path: `service/returns/${row.id}`,
  archived: !isOpenReturn(row.status),
  createdAt: row.createdAt,
});

registerAppRecordType({
  type: SERVICE_RETURN_RECORD_TYPE,
  appKey: SERVICE_APP_KEY,
  icon: "undo-2",
  permissions: {
    read: { service_return: ["read"] },
    update: { service_return: ["update"] },
  },
  load: async (workspaceId, ids) => {
    if (ids.length === 0) return new Map();
    const rows = await selectReturns(
      workspaceId,
      inArray(serviceReturnTable.id, [...ids]),
    );
    return new Map(rows.map((row) => [row.id, summaryOf(row)]));
  },
  findByNumber: async (workspaceId, code) => {
    const rows = await selectReturns(
      workspaceId,
      sql`lower(${serviceReturnTable.number}) = lower(${code})`,
    ).limit(10);
    return rows.map((row) => row.id);
  },
  search: async (workspaceId, text, limit) => {
    const pattern = `%${escapeLikePattern(text)}%`;
    const rows = await selectReturns(
      workspaceId,
      sql`(${serviceReturnTable.number} ilike ${pattern} or ${serviceReturnTable.reference} ilike ${pattern} or ${customerTable.name} ilike ${pattern})`,
    )
      .orderBy(
        desc(sql`lower(${serviceReturnTable.number}) = lower(${text})`),
        desc(serviceReturnTable.createdAt),
      )
      .limit(Math.min(Math.max(limit, 1), 50));
    return rows.map(summaryOf);
  },
  exportList: {
    columns: [
      "number",
      "status",
      "customer_number",
      "customer",
      "reference",
      "lines",
      "created_at",
      "authorized_at",
      "received_at",
      "closed_at",
    ],
    fileName: "customer-returns",
    rows: async (workspaceId, query, limit) =>
      (
        await returnsToExport(
          workspaceId,
          pickListFilters(listReturnsFilters, query),
          limit,
        )
      ).map((row) => [
        row.number,
        row.status,
        row.customer.number,
        row.customer.name,
        row.reference,
        row.lineCount,
        row.createdAt,
        row.authorizedAt,
        row.receivedAt,
        row.closedAt,
      ]),
  },
});

import { and, desc, eq, ilike, inArray, or, type SQL, sql } from "drizzle-orm";
import {
  type AppRecordSummary,
  registerAppRecordType,
} from "../app-record/registry";
import db from "../database";
import { customerTable, serviceContractTable } from "../database/schema";
import { escapeLikePattern } from "../search/like-pattern";
import {
  SERVICE_APP_KEY,
  SERVICE_CONTRACT_RECORD_TYPE,
} from "../service/types";

// Contracts in the shared services: history, files, comments, search, scans
// and task links. A contract belongs to the workspace, not to a project.

const selectContracts = (workspaceId: string, where: SQL | undefined) =>
  db
    .select({
      id: serviceContractTable.id,
      number: serviceContractTable.number,
      name: serviceContractTable.name,
      status: serviceContractTable.status,
      createdAt: serviceContractTable.createdAt,
      customer: customerTable.name,
    })
    .from(serviceContractTable)
    .innerJoin(
      customerTable,
      eq(customerTable.id, serviceContractTable.customerId),
    )
    .where(and(eq(serviceContractTable.workspaceId, workspaceId), where));

const summaryOf = (
  row: Awaited<ReturnType<typeof selectContracts>>[number],
): AppRecordSummary => ({
  id: row.id,
  number: row.number,
  title: `${row.name} · ${row.customer}`,
  status: row.status,
  path: `service/contracts/${row.id}`,
  archived: row.status === "cancelled",
  createdAt: row.createdAt,
});

registerAppRecordType({
  type: SERVICE_CONTRACT_RECORD_TYPE,
  appKey: SERVICE_APP_KEY,
  icon: "file-signature",
  permissions: {
    read: { service_contract: ["read"] },
    update: { service_contract: ["update"] },
  },
  load: async (workspaceId, ids) => {
    if (ids.length === 0) return new Map();
    const rows = await selectContracts(
      workspaceId,
      inArray(serviceContractTable.id, [...ids]),
    );
    return new Map(rows.map((row) => [row.id, summaryOf(row)]));
  },
  findByNumber: async (workspaceId, code) => {
    const rows = await selectContracts(
      workspaceId,
      sql`lower(${serviceContractTable.number}) = lower(${code})`,
    ).limit(10);
    return rows.map((row) => row.id);
  },
  search: async (workspaceId, text, limit) => {
    const pattern = `%${escapeLikePattern(text)}%`;
    const rows = await selectContracts(
      workspaceId,
      or(
        ilike(serviceContractTable.number, pattern),
        ilike(serviceContractTable.name, pattern),
        ilike(customerTable.name, pattern),
      ),
    )
      .orderBy(desc(serviceContractTable.createdAt))
      .limit(Math.min(Math.max(limit, 1), 50));
    return rows.map(summaryOf);
  },
});

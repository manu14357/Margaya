import { and, desc, eq, ilike, inArray, or, type SQL, sql } from "drizzle-orm";
import {
  type AppRecordSummary,
  registerAppRecordType,
} from "../app-record/registry";
import db from "../database";
import {
  customerTable,
  itemTable,
  registerItemTable,
  serviceUnitTable,
} from "../database/schema";
import { escapeLikePattern } from "../search/like-pattern";
import { SERVICE_APP_KEY, SERVICE_UNIT_RECORD_TYPE } from "../service/types";
import { exportUnitRows, UNIT_CSV_COLUMNS } from "./csv";

// Units in the shared services: task links, history, files, search,
// favourites, the scan lookup and the CSV export. A unit belongs to the
// workspace, not to a project.

const selectUnits = (workspaceId: string, where: SQL | undefined) =>
  db
    .select({
      id: serviceUnitTable.id,
      serialNumber: serviceUnitTable.serialNumber,
      name: serviceUnitTable.name,
      status: serviceUnitTable.status,
      createdAt: serviceUnitTable.createdAt,
      customer: customerTable.name,
    })
    .from(serviceUnitTable)
    .innerJoin(customerTable, eq(customerTable.id, serviceUnitTable.customerId))
    .leftJoin(itemTable, eq(itemTable.id, serviceUnitTable.itemId))
    .leftJoin(
      registerItemTable,
      eq(registerItemTable.id, serviceUnitTable.registerItemId),
    )
    .where(and(eq(serviceUnitTable.workspaceId, workspaceId), where));

const summaryOf = (
  row: Awaited<ReturnType<typeof selectUnits>>[number],
): AppRecordSummary => ({
  id: row.id,
  number: row.serialNumber,
  title: `${row.name} · ${row.customer}`,
  status: row.status,
  path: `service/units/${row.id}`,
  archived: row.status === "retired",
  createdAt: row.createdAt,
});

registerAppRecordType({
  type: SERVICE_UNIT_RECORD_TYPE,
  appKey: SERVICE_APP_KEY,
  icon: "package-check",
  permissions: {
    read: { service_unit: ["read"] },
    update: { service_unit: ["update"] },
  },
  load: async (workspaceId, ids) => {
    if (ids.length === 0) return new Map();
    const rows = await selectUnits(
      workspaceId,
      inArray(serviceUnitTable.id, [...ids]),
    );
    return new Map(rows.map((row) => [row.id, summaryOf(row)]));
  },
  // Two makers may use one serial number: the scan then asks which one. The
  // label of its asset finds the unit as well.
  findByNumber: async (workspaceId, code) => {
    const rows = await selectUnits(
      workspaceId,
      or(
        sql`lower(${serviceUnitTable.serialNumber}) = lower(${code})`,
        sql`lower(${registerItemTable.code}) = lower(${code})`,
      ),
    ).limit(10);
    return rows.map((row) => row.id);
  },
  search: async (workspaceId, text, limit) => {
    const pattern = `%${escapeLikePattern(text)}%`;
    const rows = await selectUnits(
      workspaceId,
      or(
        ilike(serviceUnitTable.serialNumber, pattern),
        ilike(serviceUnitTable.name, pattern),
        ilike(itemTable.number, pattern),
        ilike(customerTable.name, pattern),
      ),
    )
      .orderBy(
        desc(
          sql`coalesce(lower(${serviceUnitTable.serialNumber}) = lower(${text}), false)`,
        ),
        desc(serviceUnitTable.createdAt),
      )
      .limit(Math.min(Math.max(limit, 1), 50));
    return rows.map(summaryOf);
  },
  exportList: {
    columns: UNIT_CSV_COLUMNS,
    fileName: "customer-units",
    rows: (workspaceId, query, limit) =>
      exportUnitRows(workspaceId, query, limit),
  },
});

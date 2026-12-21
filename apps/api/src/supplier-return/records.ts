import { and, desc, eq, ilike, inArray, or, type SQL, sql } from "drizzle-orm";
import {
  type AppRecordSummary,
  registerAppRecordType,
} from "../app-record/registry";
import db from "../database";
import {
  purchaseOrderTable,
  type SupplierReturnStatus,
  supplierReturnTable,
  supplierTable,
} from "../database/schema";
import { registerSequence } from "../numbering/definitions";
import { PURCHASING_APP_KEY } from "../purchasing/types";
import { escapeLikePattern } from "../search/like-pattern";
import "./subscribers";
import { SUPPLIER_RETURN_RECORD_TYPE } from "./types";

// Supplier returns for the shared record services: history, links, files,
// search and scan. The title is the supplier's name. A return of an order in
// a hidden project is hidden with it (projectId on the summary).

registerSequence({
  key: SUPPLIER_RETURN_RECORD_TYPE,
  appKey: PURCHASING_APP_KEY,
  prefix: "RTS-",
  padding: 5,
});

const SEARCH_MAX = 50;

function selectReturns(workspaceId: string, where: SQL | undefined) {
  return db
    .select({
      id: supplierReturnTable.id,
      number: supplierReturnTable.number,
      title: supplierTable.name,
      status: supplierReturnTable.status,
      createdAt: supplierReturnTable.createdAt,
      projectId: purchaseOrderTable.projectId,
    })
    .from(supplierReturnTable)
    .innerJoin(
      supplierTable,
      eq(supplierTable.id, supplierReturnTable.supplierId),
    )
    .leftJoin(
      purchaseOrderTable,
      eq(purchaseOrderTable.id, supplierReturnTable.purchaseOrderId),
    )
    .where(and(eq(supplierReturnTable.workspaceId, workspaceId), where));
}

function summary(row: {
  id: string;
  number: string;
  title: string;
  status: SupplierReturnStatus;
  createdAt: Date;
  projectId: string | null;
}): AppRecordSummary {
  return {
    id: row.id,
    number: row.number,
    title: row.title,
    status: row.status,
    path: `purchasing/returns/${row.id}`,
    archived: row.status === "cancelled",
    createdAt: row.createdAt,
    projectId: row.projectId,
  };
}

registerAppRecordType({
  type: SUPPLIER_RETURN_RECORD_TYPE,
  appKey: PURCHASING_APP_KEY,
  permissions: {
    read: { purchase_order: ["read"] },
    update: { purchase_order: ["update"] },
  },
  load: async (workspaceId, ids) => {
    if (ids.length === 0) return new Map();
    const rows = await selectReturns(
      workspaceId,
      inArray(supplierReturnTable.id, [...ids]),
    );
    return new Map(rows.map((row) => [row.id, summary(row)]));
  },
  findByNumber: async (workspaceId, code) => {
    const rows = await selectReturns(
      workspaceId,
      sql`lower(${supplierReturnTable.number}) = lower(${code})`,
    ).limit(5);
    return rows.map((row) => row.id);
  },
  search: async (workspaceId, text, limit) => {
    const pattern = `%${escapeLikePattern(text)}%`;
    const rows = await selectReturns(
      workspaceId,
      or(
        ilike(supplierReturnTable.number, pattern),
        ilike(supplierReturnTable.supplierRma, pattern),
        ilike(supplierTable.name, pattern),
      ),
    )
      .orderBy(desc(supplierReturnTable.createdAt))
      .limit(Math.min(Math.max(limit, 1), SEARCH_MAX));
    return rows.map(summary);
  },
});

import { and, desc, eq, ilike, inArray, or, type SQL, sql } from "drizzle-orm";
import {
  type AppRecordSummary,
  registerAppRecordType,
} from "../app-record/registry";
import db from "../database";
import {
  type PurchaseOrderStatus,
  purchaseOrderTable,
  supplierTable,
} from "../database/schema";
import {
  PURCHASE_ORDER_RECORD_TYPE,
  PURCHASING_APP_KEY,
} from "../purchasing/types";
import { escapeLikePattern } from "../search/like-pattern";

// Purchase orders for the shared record services: task links, history,
// files, search, favourites and scan. The title is the supplier's name. The
// CSV export and the PDF have routes of their own, because they carry
// prices that only some readers may see.

const SEARCH_MAX = 50;

function selectOrders(workspaceId: string, where: SQL | undefined) {
  return db
    .select({
      id: purchaseOrderTable.id,
      number: purchaseOrderTable.number,
      title: supplierTable.name,
      status: purchaseOrderTable.status,
      createdAt: purchaseOrderTable.createdAt,
      projectId: purchaseOrderTable.projectId,
    })
    .from(purchaseOrderTable)
    .innerJoin(
      supplierTable,
      eq(supplierTable.id, purchaseOrderTable.supplierId),
    )
    .where(and(eq(purchaseOrderTable.workspaceId, workspaceId), where));
}

function summary(row: {
  id: string;
  number: string;
  title: string;
  status: PurchaseOrderStatus;
  createdAt: Date;
  projectId: string | null;
}): AppRecordSummary {
  return {
    id: row.id,
    number: row.number,
    title: row.title,
    status: row.status,
    path: `purchasing/orders/${row.id}`,
    archived: row.status === "closed" || row.status === "cancelled",
    createdAt: row.createdAt,
    projectId: row.projectId,
  };
}

registerAppRecordType({
  type: PURCHASE_ORDER_RECORD_TYPE,
  appKey: PURCHASING_APP_KEY,
  permissions: {
    read: { purchase_order: ["read"] },
    update: { purchase_order: ["update"] },
  },
  load: async (workspaceId, ids) => {
    if (ids.length === 0) return new Map();
    const rows = await selectOrders(
      workspaceId,
      inArray(purchaseOrderTable.id, [...ids]),
    );
    return new Map(rows.map((row) => [row.id, summary(row)]));
  },
  findByNumber: async (workspaceId, code) => {
    const rows = await selectOrders(
      workspaceId,
      sql`lower(${purchaseOrderTable.number}) = lower(${code})`,
    ).limit(5);
    return rows.map((row) => row.id);
  },
  search: async (workspaceId, text, limit) => {
    const pattern = `%${escapeLikePattern(text)}%`;
    const rows = await selectOrders(
      workspaceId,
      or(
        ilike(purchaseOrderTable.number, pattern),
        ilike(purchaseOrderTable.supplierReference, pattern),
        ilike(supplierTable.name, pattern),
      ),
    )
      .orderBy(
        desc(sql`lower(${purchaseOrderTable.number}) = lower(${text})`),
        desc(purchaseOrderTable.createdAt),
      )
      .limit(Math.min(Math.max(limit, 1), SEARCH_MAX));
    return rows.map(summary);
  },
});

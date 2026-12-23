import { and, desc, eq, ilike, inArray, or, type SQL, sql } from "drizzle-orm";
import {
  type AppRecordSummary,
  registerAppRecordType,
} from "../../app-record/registry";
import db from "../../database";
import {
  purchaseOrderTable,
  type SupplierBillStatus,
  supplierBillLineTable,
  supplierBillTable,
  supplierTable,
} from "../../database/schema";
import { registerSequence } from "../../numbering/definitions";
import { PURCHASING_APP_KEY } from "../../purchasing/types";
import { escapeLikePattern } from "../../search/like-pattern";
import { SUPPLIER_BILL_RECORD_TYPE, SUPPLIER_CREDIT_SEQUENCE } from "./types";

// Supplier bills for the shared record services: files (the supplier's
// PDF), history, links, search and scan. The title is the supplier's name;
// summaries never carry an amount. A bill on an order of a hidden project is
// hidden with it (canView).

registerSequence({
  key: SUPPLIER_BILL_RECORD_TYPE,
  appKey: PURCHASING_APP_KEY,
  prefix: "BILL-",
  padding: 5,
});

registerSequence({
  key: SUPPLIER_CREDIT_SEQUENCE,
  appKey: PURCHASING_APP_KEY,
  prefix: "SCR-",
  padding: 5,
});

const SEARCH_MAX = 50;

function selectBills(workspaceId: string, where: SQL | undefined) {
  return db
    .select({
      id: supplierBillTable.id,
      number: supplierBillTable.number,
      title: supplierTable.name,
      status: supplierBillTable.status,
      createdAt: supplierBillTable.createdAt,
    })
    .from(supplierBillTable)
    .innerJoin(
      supplierTable,
      eq(supplierTable.id, supplierBillTable.supplierId),
    )
    .where(and(eq(supplierBillTable.workspaceId, workspaceId), where));
}

function summary(row: {
  id: string;
  number: string;
  title: string;
  status: SupplierBillStatus;
  createdAt: Date;
}): AppRecordSummary {
  return {
    id: row.id,
    number: row.number,
    title: row.title,
    status: row.status,
    path: `purchasing/bills/${row.id}`,
    archived: row.status === "void",
    createdAt: row.createdAt,
  };
}

registerAppRecordType({
  type: SUPPLIER_BILL_RECORD_TYPE,
  appKey: PURCHASING_APP_KEY,
  permissions: {
    read: { supplier_bill: ["read"] },
    update: { supplier_bill: ["update"] },
  },
  load: async (workspaceId, ids) => {
    if (ids.length === 0) return new Map();
    const rows = await selectBills(
      workspaceId,
      inArray(supplierBillTable.id, [...ids]),
    );
    return new Map(rows.map((row) => [row.id, summary(row)]));
  },
  findByNumber: async (workspaceId, code) => {
    const rows = await selectBills(
      workspaceId,
      sql`lower(${supplierBillTable.number}) = lower(${code})`,
    ).limit(5);
    return rows.map((row) => row.id);
  },
  search: async (workspaceId, text, limit) => {
    const pattern = `%${escapeLikePattern(text)}%`;
    const rows = await selectBills(
      workspaceId,
      or(
        ilike(supplierBillTable.number, pattern),
        ilike(supplierBillTable.supplierReference, pattern),
        ilike(supplierTable.name, pattern),
      ),
    )
      .orderBy(desc(supplierBillTable.createdAt))
      .limit(Math.min(Math.max(limit, 1), SEARCH_MAX));
    return rows.map(summary);
  },
  canView: async (viewer, ids) => {
    if (viewer.hiddenProjectIds.size === 0) return new Set(ids);
    const blocked = await db
      .selectDistinct({ billId: supplierBillLineTable.billId })
      .from(supplierBillLineTable)
      .innerJoin(
        purchaseOrderTable,
        eq(purchaseOrderTable.id, supplierBillLineTable.orderId),
      )
      .where(
        and(
          inArray(supplierBillLineTable.billId, [...ids]),
          inArray(purchaseOrderTable.projectId, [...viewer.hiddenProjectIds]),
        ),
      );
    const hidden = new Set(blocked.map((row) => row.billId));
    return new Set(ids.filter((id) => !hidden.has(id)));
  },
  // A void bill keeps its files as they were.
  canEdit: async (viewer, recordId) => {
    const [row] = await db
      .select({ status: supplierBillTable.status })
      .from(supplierBillTable)
      .where(
        and(
          eq(supplierBillTable.id, recordId),
          eq(supplierBillTable.workspaceId, viewer.workspaceId),
        ),
      )
      .limit(1);
    return row?.status !== "void";
  },
});

import { numberedRecordQueries } from "../app-record/numbered-queries";
import { registerAppRecordType } from "../app-record/registry";
import { supplierTable } from "../database/schema";
import { PURCHASING_APP_KEY, SUPPLIER_RECORD_TYPE } from "../purchasing/types";
import { exportSupplierRows, SUPPLIER_CSV_COLUMNS } from "./csv";

// Suppliers in the shared services: task links, history, search, favourites,
// scan lookup, files and the CSV export of the list. Suppliers belong to the
// workspace, not to a project, and their summaries hold no prices.

registerAppRecordType({
  type: SUPPLIER_RECORD_TYPE,
  appKey: PURCHASING_APP_KEY,
  icon: "building-2",
  permissions: {
    read: { supplier: ["read"] },
    update: { supplier: ["update"] },
  },
  ...numberedRecordQueries({
    table: supplierTable,
    columns: {
      id: supplierTable.id,
      workspaceId: supplierTable.workspaceId,
      number: supplierTable.number,
      title: supplierTable.name,
      status: supplierTable.status,
      createdAt: supplierTable.createdAt,
    },
    path: (id) => `purchasing/suppliers/${id}`,
    archived: (row) => row.status === "inactive" || row.status === "rejected",
  }),
  exportList: {
    columns: SUPPLIER_CSV_COLUMNS,
    fileName: "suppliers",
    rows: (workspaceId, query, limit) =>
      exportSupplierRows(workspaceId, query, limit),
  },
});

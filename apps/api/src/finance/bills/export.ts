import { roundDecimal } from "@margaya/apps";
import { asc, desc, eq } from "drizzle-orm";
import db from "../../database";
import {
  itemTable,
  purchaseOrderTable,
  supplierBillLineTable,
  supplierBillTable,
  supplierTable,
} from "../../database/schema";
import { numberCell } from "../../inventory-stock/movements";
import { MAX_EXPORT_ROWS } from "../../purchase-order/types";
import type { CellValue } from "../../task-export/encoders/cell";
import { CSV_BOM, csvLine } from "../../task-export/encoders/csv";
import { signedAmount } from "./credits";
import { negate } from "./math";
import { type BillCaller, type BillFilter, billConditions } from "./service";

// The CSV of supplier bills and credits: one row per line, with its bill's
// fields repeated, for a spreadsheet or an accounting tool. A credit's
// amounts are below zero, so a column adds up to what is owed.

const COLUMNS = [
  "number",
  "kind",
  "status",
  "match",
  "supplier_number",
  "supplier",
  "supplier_reference",
  "credit_for",
  "bill_date",
  "due_date",
  "paid_on",
  "line",
  "order_number",
  "item",
  "description",
  "quantity",
  "currency",
  "unit_price",
  "line_amount",
  "tax_percent",
  "bill_total",
] as const;

export async function billsCsv(
  caller: BillCaller,
  filter: BillFilter,
): Promise<{ csv: string; rows: number; truncated: boolean }> {
  const found = await db
    .select({
      bill: supplierBillTable,
      line: supplierBillLineTable,
      supplierNumber: supplierTable.number,
      supplierName: supplierTable.name,
      orderNumber: purchaseOrderTable.number,
      itemNumber: itemTable.number,
    })
    .from(supplierBillTable)
    .innerJoin(
      supplierTable,
      eq(supplierTable.id, supplierBillTable.supplierId),
    )
    .leftJoin(
      supplierBillLineTable,
      eq(supplierBillLineTable.billId, supplierBillTable.id),
    )
    .leftJoin(
      purchaseOrderTable,
      eq(purchaseOrderTable.id, supplierBillLineTable.orderId),
    )
    .leftJoin(itemTable, eq(itemTable.id, supplierBillLineTable.itemId))
    .where(billConditions(caller, filter))
    .orderBy(
      desc(supplierBillTable.billDate),
      desc(supplierBillTable.createdAt),
      asc(supplierBillTable.id),
      asc(supplierBillLineTable.position),
    )
    .limit(MAX_EXPORT_ROWS + 1);
  const rows = found.slice(0, MAX_EXPORT_ROWS);
  let csv = CSV_BOM + csvLine(COLUMNS);
  let position = 0;
  let current = "";
  for (const { bill, line, ...row } of rows) {
    position = bill.id === current ? position + 1 : 1;
    current = bill.id;
    const signed = (value: string) =>
      numberCell(
        roundDecimal(bill.kind === "credit" ? negate(value) : value, 4),
      );
    const cells: CellValue[] = [
      bill.number,
      bill.kind,
      bill.status,
      bill.matchResult ?? "",
      row.supplierNumber,
      row.supplierName,
      bill.supplierReference ?? "",
      line?.creditReason ?? "",
      bill.billDate,
      bill.dueDate ?? "",
      bill.paidOn ?? "",
      line ? position : "",
      row.orderNumber ?? "",
      row.itemNumber ?? "",
      line?.description ?? "",
      line ? roundDecimal(line.quantity) : "",
      bill.currency,
      line ? roundDecimal(line.unitPrice, 6) : "",
      line ? signed(signedAmount(line)) : "",
      line?.taxRate ? roundDecimal(line.taxRate, 3) : "",
      signed(bill.total),
    ];
    csv += csvLine(cells);
  }
  return { csv, rows: rows.length, truncated: found.length > MAX_EXPORT_ROWS };
}

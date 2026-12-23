import { roundDecimal } from "@margaya/apps";
import { eq } from "drizzle-orm";
import db from "../database";
import { unitTable } from "../database/schema";
import { numberCell } from "../inventory-stock/movements";
import { salesLineAmount } from "../sales/money";
import type { CellValue } from "../task-export/encoders/cell";
import { CSV_BOM, csvLine } from "../task-export/encoders/csv";
import { exportRows, type InvoiceFilter, type InvoiceReader } from "./queries";
import { MAX_EXPORT_ROWS } from "./types";

// The CSV of invoices: one row per line, with its invoice's fields repeated,
// for a spreadsheet or an accounting tool. The price columns stay, empty, for
// people who may not see prices.

const COLUMNS = [
  "invoice_number",
  "status",
  "overdue",
  "customer_number",
  "customer",
  "customer_po",
  "order_number",
  "service_job_number",
  "invoice_date",
  "due_date",
  "paid_on",
  "line",
  "item",
  "description",
  "customer_part_number",
  "quantity",
  "unit",
  "currency",
  "unit_price",
  "discount_percent",
  "line_amount",
  "tax_percent",
  "invoice_total",
] as const;

export async function invoiceCsv(
  reader: InvoiceReader,
  filter: InvoiceFilter,
): Promise<{ csv: string; rows: number; truncated: boolean }> {
  const [found, units] = await Promise.all([
    exportRows(reader, filter, MAX_EXPORT_ROWS + 1),
    db
      .select({ id: unitTable.id, code: unitTable.code })
      .from(unitTable)
      .where(eq(unitTable.workspaceId, reader.workspaceId)),
  ]);
  const unitCodes = new Map(units.map((unit) => [unit.id, unit.code]));
  const truncated = found.length > MAX_EXPORT_ROWS;
  const rows = found.slice(0, MAX_EXPORT_ROWS);
  const price = (value: string | undefined, scale: number) =>
    reader.prices && value !== undefined
      ? // A credit note's amounts are below zero.
        numberCell(roundDecimal(value, scale))
      : "";
  let csv = CSV_BOM + csvLine(COLUMNS);
  let position = 0;
  let current = "";
  for (const { invoice, line, item, ...row } of rows) {
    position = invoice.id === current ? position + 1 : 1;
    current = invoice.id;
    const cells: CellValue[] = [
      invoice.number,
      invoice.status,
      row.overdue ? "yes" : "",
      row.customerNumber,
      row.customer.name,
      invoice.customerPo ?? "",
      row.orderNumber ?? "",
      row.jobNumber ?? "",
      invoice.invoiceDate,
      invoice.dueDate,
      invoice.paidOn ?? "",
      line ? position : "",
      item?.number
        ? [item.number, item.revision].filter(Boolean).join(" ")
        : "",
      line?.description ?? "",
      line?.customerPartNumber ?? "",
      line ? numberCell(roundDecimal(line.quantity)) : "",
      line?.unitId ? (unitCodes.get(line.unitId) ?? "") : "",
      invoice.currency,
      price(line?.unitPrice, 6),
      price(line?.discountPercent, 3),
      line ? price(salesLineAmount(line, invoice.currency), 4) : "",
      price(row.taxPercent, 3),
      price(row.total, 4),
    ];
    csv += csvLine(cells);
  }
  return { csv, rows: rows.length, truncated };
}

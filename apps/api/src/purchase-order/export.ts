import { roundDecimal } from "@margaya/apps";
import { eq } from "drizzle-orm";
import db from "../database";
import { unitTable } from "../database/schema";
import type { CellValue } from "../task-export/encoders/cell";
import { CSV_BOM, csvLine } from "../task-export/encoders/csv";
import { lineAmount } from "./money";
import { exportRows, type OrderFilter, type OrderReader } from "./queries";
import { isOpenStatus, outstandingQuantity } from "./status";
import { MAX_EXPORT_ROWS } from "./types";

// The CSV of purchase orders: one row per line, with its order's fields
// repeated, so a spreadsheet can filter and sum it. The price columns stay,
// empty, for people who may not see prices.

const COLUMNS = [
  "order_number",
  "revision",
  "status",
  "supplier",
  "supplier_reference",
  "order_date",
  "buyer",
  "project",
  "ship_to",
  "line",
  "item",
  "description",
  "supplier_part_number",
  "quantity",
  "unit",
  "received_quantity",
  "outstanding_quantity",
  "closed_short",
  "required_date",
  "promised_date",
  "due_date",
  "currency",
  "unit_price",
  "setup_price",
  "line_amount",
  "order_total",
] as const;

export async function orderCsv(
  reader: OrderReader,
  filter: OrderFilter,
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
    reader.prices && value !== undefined ? roundDecimal(value, scale) : "";
  let csv = CSV_BOM + csvLine(COLUMNS);
  for (const { order, line, ...row } of rows) {
    const cells: CellValue[] = [
      order.number,
      order.revision,
      order.status,
      row.supplierName,
      order.supplierReference ?? "",
      order.orderDate ?? "",
      row.buyerName ?? "",
      row.projectName ?? "",
      order.shipToText ?? row.siteName ?? "",
      line ? line.position + 1 : "",
      row.itemNumber
        ? [row.itemNumber, row.itemRevision].filter(Boolean).join(" ")
        : "",
      line?.description ?? "",
      line?.supplierPartNumber ?? "",
      line ? roundDecimal(line.quantity) : "",
      line?.unitId ? (unitCodes.get(line.unitId) ?? "") : "",
      line ? roundDecimal(line.receivedQuantity) : "",
      line && isOpenStatus(order.status) ? outstandingQuantity(line) : "",
      line?.shortClosedAt ? "yes" : "",
      line?.requiredDate ?? order.requiredDate ?? "",
      line?.promisedDate ?? order.promisedDate ?? "",
      row.due ?? "",
      order.currency,
      price(line?.unitPrice, 6),
      price(line?.setupPrice, 4),
      line ? price(lineAmount(line, order.currency), 4) : "",
      price(order.total, 4),
    ];
    csv += csvLine(cells);
  }
  return { csv, rows: rows.length, truncated };
}

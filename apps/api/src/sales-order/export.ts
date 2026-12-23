import { roundDecimal } from "@margaya/apps";
import { eq } from "drizzle-orm";
import db from "../database";
import { unitTable } from "../database/schema";
import { salesLineAmount } from "../sales/money";
import type { CellValue } from "../task-export/encoders/cell";
import { CSV_BOM, csvLine } from "../task-export/encoders/csv";
import { exportRows, type OrderFilter, type OrderReader } from "./queries";
import {
  billableQuantity,
  isOpenStatus,
  quantityToInvoice,
  quantityToShip,
} from "./status";
import { MAX_EXPORT_ROWS } from "./types";

// The CSV of sales orders: one row per line, with its order's fields
// repeated, so a spreadsheet can filter and sum it. The price columns stay,
// empty, for people who may not see prices.

const COLUMNS = [
  "order_number",
  "status",
  "customer_number",
  "customer",
  "customer_po",
  "owner",
  "order_date",
  "ships_from",
  "line",
  "kind",
  "item",
  "description",
  "customer_part_number",
  "quantity",
  "unit",
  "shipped_quantity",
  "to_ship_quantity",
  "invoiced_quantity",
  "to_invoice_quantity",
  "closed_short",
  "promised_date",
  "currency",
  "unit_price",
  "discount_percent",
  "line_amount",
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
  let csv = CSV_BOM + csvLine(COLUMNS);
  for (const { order, line, ...row } of rows) {
    const open = isOpenStatus(order.status);
    const price = (value: string | undefined, scale: number) =>
      reader.prices && value !== undefined ? roundDecimal(value, scale) : "";
    const cells: CellValue[] = [
      order.number,
      order.status,
      row.customerNumber,
      row.customerName,
      order.customerPo ?? "",
      row.ownerName ?? "",
      order.orderDate ?? "",
      row.siteName ?? "",
      line ? line.position + 1 : "",
      line?.kind ?? "",
      row.itemNumber
        ? [row.itemNumber, row.itemRevision].filter(Boolean).join(" ")
        : "",
      line?.description ?? "",
      line?.customerPartNumber ?? "",
      line ? roundDecimal(line.quantity) : "",
      line?.unitId ? (unitCodes.get(line.unitId) ?? "") : "",
      line ? roundDecimal(line.shippedQuantity) : "",
      line && open ? quantityToShip(line) : "",
      line ? roundDecimal(line.invoicedQuantity) : "",
      line && open ? quantityToInvoice(line) : "",
      line?.closedShortAt ? "yes" : "",
      row.promised ?? "",
      order.currency,
      price(line?.unitPrice, 6),
      price(line?.discountPercent, 3),
      line && reader.prices
        ? salesLineAmount(
            { ...line, quantity: billableQuantity(line) },
            order.currency,
          )
        : "",
    ];
    csv += csvLine(cells);
  }
  return { csv, rows: rows.length, truncated };
}

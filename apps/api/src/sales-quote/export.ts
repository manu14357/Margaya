import { roundDecimal } from "@margaya/apps";
import { eq } from "drizzle-orm";
import db from "../database";
import { unitTable } from "../database/schema";
import type { CellValue } from "../task-export/encoders/cell";
import { CSV_BOM, csvLine } from "../task-export/encoders/csv";
import { getWorkspaceTimezone } from "../utils/timezone";
import { localDateString } from "../utils/zoned-date";
import { breakAmount, quoteTotals } from "./money";
import { exportQuoteRows, type QuoteFilter, type QuoteReader } from "./queries";
import { MAX_EXPORT_ROWS } from "./types";

// The CSV of quotes: one row per quantity of a line, with its line's and
// quote's fields repeated, so a spreadsheet can filter and sum it. A line
// without quantities, and a quote without lines, still get a row. The price
// columns stay, empty, for people who may not see prices.

const COLUMNS = [
  "quote_number",
  "revision",
  "status",
  "customer_number",
  "customer",
  "reference",
  "owner",
  "created_on",
  "expires_on",
  "order_number",
  "line",
  "kind",
  "item",
  "description",
  "customer_part_number",
  "no_quote",
  "quantity",
  "unit",
  "lead_time_days",
  "accepted",
  "currency",
  "unit_price",
  "discount_percent",
  "line_amount",
  "tax_percent",
  "quote_total",
] as const;

export async function quoteCsv(
  reader: QuoteReader,
  filter: QuoteFilter,
): Promise<{ csv: string; rows: number; truncated: boolean }> {
  // Each quote gives a row at least, so this many quotes always fill the cap.
  const [{ quotes, items }, units, zone] = await Promise.all([
    exportQuoteRows(reader, filter, MAX_EXPORT_ROWS + 1),
    db
      .select({ id: unitTable.id, code: unitTable.code })
      .from(unitTable)
      .where(eq(unitTable.workspaceId, reader.workspaceId)),
    getWorkspaceTimezone(reader.workspaceId),
  ]);
  const unitCodes = new Map(units.map((unit) => [unit.id, unit.code]));
  const price = (value: string | undefined, scale: number) =>
    reader.prices && value !== undefined ? roundDecimal(value, scale) : "";
  const cells: CellValue[][] = [];
  for (const row of quotes) {
    const { quote } = row;
    const total = quoteTotals(quote, row.lines).total;
    const head: CellValue[] = [
      quote.number,
      quote.revision,
      row.status,
      row.customerNumber,
      row.customerName,
      quote.reference ?? "",
      row.ownerName ?? "",
      localDateString(quote.createdAt, zone),
      quote.expiresOn ?? "",
      row.order?.number ?? "",
    ];
    const tail: CellValue[] = [
      quote.currency,
      "",
      "",
      "",
      price(quote.taxPercent, 3),
      price(total, 4),
    ];
    if (row.lines.length === 0) {
      cells.push([...head, ...Array(10).fill(""), ...tail]);
      continue;
    }
    for (const line of row.lines) {
      const item = line.itemId ? items.get(line.itemId) : undefined;
      const about: CellValue[] = [
        line.position + 1,
        line.kind,
        item?.number ?? "",
        line.description,
        line.customerPartNumber ?? "",
        line.noQuote ? "yes" : "",
      ];
      const unitId = line.unitId ?? item?.unitId;
      const unit = unitId ? (unitCodes.get(unitId) ?? "") : "";
      if (line.breaks.length === 0) {
        cells.push([...head, ...about, "", unit, "", "", ...tail]);
        continue;
      }
      for (const entry of line.breaks) {
        cells.push([
          ...head,
          ...about,
          roundDecimal(entry.quantity),
          unit,
          entry.leadTimeDays ?? "",
          line.acceptedBreakId === entry.id ? "yes" : "",
          quote.currency,
          price(entry.unitPrice, 6),
          price(entry.discountPercent, 3),
          price(breakAmount(entry, quote.currency), 4),
          price(quote.taxPercent, 3),
          price(total, 4),
        ]);
      }
    }
  }
  const truncated = cells.length > MAX_EXPORT_ROWS;
  const rows = cells.slice(0, MAX_EXPORT_ROWS);
  let csv = CSV_BOM + csvLine(COLUMNS);
  for (const line of rows) csv += csvLine(line);
  return { csv, rows: rows.length, truncated };
}

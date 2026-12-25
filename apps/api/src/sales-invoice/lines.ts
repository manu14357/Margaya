import {
  compareDecimal,
  fitsQuantityColumn,
  isDecimalString,
  roundDecimal,
} from "@margaya/apps";
import { and, eq, inArray } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { type CustomerRow, pricesFor } from "../customer/service";
import { type salesInvoiceLineTable, unitTable } from "../database/schema";
import { taxForLine } from "../finance/tax-codes";
import { type Executor, loadStockItems } from "../inventory/catalog";
import { assertNotTooLarge } from "../unit/service";
import { workspaceToday } from "../utils/timezone";

// What a typed invoice line becomes before it is saved. Prices may be below
// zero, for a deduction such as a deposit already paid; quantities may not.

export type InvoiceLineInput = {
  /** The order line it bills; several lines may bill the same one. */
  orderLineId?: string | null;
  itemId?: string | null;
  description?: string | null;
  customerPartNumber?: string | null;
  unitId?: string | null;
  quantity: string;
  unitPrice: string;
  discountPercent?: string | null;
  /** A sales tax code; null: the invoice's own percent. */
  taxCodeId?: string | null;
  /** The rate an order line kept, carried as it is; never from a client. */
  taxRate?: string | null;
};

/** As a person sends it: without a price, the customer's price is taken. */
export type TypedInvoiceLine = Omit<
  InvoiceLineInput,
  "unitPrice" | "orderLineId" | "taxRate"
> & { unitPrice?: string | null };

export type PreparedInvoiceLine = Omit<
  typeof salesInvoiceLineTable.$inferInsert,
  "workspaceId" | "invoiceId" | "position"
>;

export function bad(message: string): never {
  throw new HTTPException(400, { message });
}

/** A decimal the column holds, with at most `scale` places. */
export function checkedDecimal(
  value: string,
  field: string,
  options: { scale?: number; min?: "positive" | "zero" | "any" } = {},
): string {
  const { scale = 6, min = "zero" } = options;
  assertNotTooLarge(value, field);
  if (!isDecimalString(value) || !fitsQuantityColumn(value)) {
    bad(`${field}: a decimal number`);
  }
  if (min !== "any" && compareDecimal(value, "0", 12) < 0) {
    bad(`${field}: not below zero`);
  }
  const rounded = roundDecimal(value, scale);
  if (compareDecimal(rounded, value, 12) !== 0) {
    bad(`${field}: at most ${scale} decimal places`);
  }
  if (min === "positive" && compareDecimal(rounded, "0") <= 0) {
    bad(`${field}: a number above zero`);
  }
  return rounded;
}

/** The customer's price for item lines without one; other lines cost zero. */
export async function withCustomerPrices(
  executor: Executor,
  input: {
    workspaceId: string;
    customer: CustomerRow;
    currency: string;
    lines: readonly TypedInvoiceLine[];
  },
): Promise<InvoiceLineInput[]> {
  const { lines, ...about } = input;
  const unpriced = lines.flatMap((line, index) =>
    line.itemId && !line.unitPrice
      ? [
          {
            key: String(index),
            itemId: line.itemId,
            quantity: checkedDecimal(line.quantity, "quantity", {
              min: "positive",
            }),
          },
        ]
      : [],
  );
  const prices =
    unpriced.length > 0
      ? await pricesFor(executor, {
          ...about,
          onDate: await workspaceToday(input.workspaceId, executor),
          lines: unpriced,
        })
      : null;
  return lines.map((line, index) => ({
    ...line,
    unitPrice: line.unitPrice || prices?.get(String(index))?.unitPrice || "0",
  }));
}

export function checkedPercent(value: string, field: string): string {
  const percent = checkedDecimal(value, field, { scale: 3 });
  if (compareDecimal(percent, "100") > 0) bad(`${field}: from 0 to 100`);
  return percent;
}

/**
 * Checks lines and fills the name and unit of their items. Ids of another
 * workspace are simply "not found". Throws 400 with the field's name.
 */
export async function prepareInvoiceLines(
  executor: Executor,
  workspaceId: string,
  inputs: readonly InvoiceLineInput[],
): Promise<PreparedInvoiceLine[]> {
  const items = await loadStockItems(
    executor,
    workspaceId,
    inputs.flatMap((line) => (line.itemId ? [line.itemId] : [])),
  );
  const unitIds = [
    ...new Set(inputs.flatMap((line) => (line.unitId ? [line.unitId] : []))),
  ];
  const units = new Set(
    unitIds.length === 0
      ? []
      : (
          await executor
            .select({ id: unitTable.id })
            .from(unitTable)
            .where(
              and(
                eq(unitTable.workspaceId, workspaceId),
                inArray(unitTable.id, unitIds),
              ),
            )
        ).map((unit) => unit.id),
  );
  // An order line brings the code and the rate it kept; a code
  // picked here copies its rate today.
  const taxes: { taxCodeId: string | null; taxRate: string | null }[] = [];
  for (const line of inputs) {
    taxes.push(
      line.taxRate !== undefined && line.taxRate !== null
        ? { taxCodeId: line.taxCodeId ?? null, taxRate: line.taxRate }
        : await taxForLine(
            executor,
            workspaceId,
            line.taxCodeId ?? null,
            "sales",
          ),
    );
  }
  return inputs.map((line, index) => {
    const item = line.itemId ? items.get(line.itemId) : undefined;
    if (line.itemId && !item) bad("itemId: item not found");
    if (line.unitId && !units.has(line.unitId)) bad("unitId: unit not found");
    const description = line.description?.trim() || item?.name || "";
    if (!description) bad("description: say what is billed");
    return {
      orderLineId: line.orderLineId ?? null,
      itemId: item?.id ?? null,
      description,
      customerPartNumber: line.customerPartNumber?.trim() || null,
      unitId: line.unitId ?? item?.unitId ?? null,
      quantity: checkedDecimal(line.quantity, "quantity", { min: "positive" }),
      unitPrice: checkedDecimal(line.unitPrice, "unitPrice", { min: "any" }),
      discountPercent: checkedPercent(
        line.discountPercent ?? "0",
        "discountPercent",
      ),
      ...taxes[index],
    };
  });
}

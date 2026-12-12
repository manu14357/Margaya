import {
  compareDecimal,
  fitsQuantityColumn,
  isDecimalString,
  roundDecimal,
} from "@margaya/apps";
import { and, eq, inArray } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  type CustomerRow,
  customerPartNumbers,
  pricesFor,
} from "../customer/service";
import {
  type SalesFulfilment,
  type SalesLineKind,
  unitTable,
} from "../database/schema";
import { type Executor, loadStockItems } from "../inventory/catalog";
import { assertQuantityFitsUnit } from "../unit/service";

// What a typed order line becomes before it is saved. An item is sold in its
// own unit. A price left out comes from the customer's price list; a price
// given stays as it was typed.

export type OrderLineInput = {
  kind?: SalesLineKind;
  itemId?: string | null;
  /** Required without an item; the item's name by default. */
  description?: string | null;
  customerPartNumber?: string | null;
  /** Only for a line without an item. */
  unitId?: string | null;
  quantity?: string;
  unitPrice?: string | null;
  discountPercent?: string | null;
  priceSource?: string | null;
  promisedDate?: string | null;
  fulfilment?: SalesFulfilment;
  quoteLineId?: string | null;
  note?: string | null;
};

export type PreparedLine = {
  kind: SalesLineKind;
  itemId: string | null;
  description: string;
  customerPartNumber: string | null;
  unitId: string | null;
  quantity: string;
  unitPrice: string;
  discountPercent: string;
  priceSource: string | null;
  promisedDate: string | null;
  fulfilment: SalesFulfilment;
  quoteLineId: string | null;
  note: string | null;
};

export const MANUAL_PRICE = "manual";
const CHECK_SCALE = 12;

export function bad(message: string): never {
  throw new HTTPException(400, { message });
}

/** A typed number as stored: 400 when it is no number or too precise. */
export function checkedDecimal(
  value: string,
  field: string,
  options: { aboveZero?: boolean; scale?: number; max?: string } = {},
): string {
  const scale = options.scale ?? 6;
  if (
    !isDecimalString(value) ||
    value.startsWith("-") ||
    !fitsQuantityColumn(value)
  ) {
    bad(`${field}: a number${options.aboveZero ? " above zero" : ""}`);
  }
  if (options.aboveZero && compareDecimal(value, "0", CHECK_SCALE) <= 0) {
    bad(`${field}: a number above zero`);
  }
  if (options.max && compareDecimal(value, options.max, CHECK_SCALE) > 0) {
    bad(`${field}: at most ${options.max}`);
  }
  if (compareDecimal(roundDecimal(value, scale), value, CHECK_SCALE) !== 0) {
    bad(`${field}: at most ${scale} decimal places`);
  }
  return roundDecimal(value, scale);
}

export const checkedPercent = (value: string, field: string) =>
  checkedDecimal(value, field, { scale: 3, max: "100" });

/**
 * Checks the lines and fills what was left out: name, unit, the customer's
 * part number and the price. Ids of another workspace are "not found" (400).
 */
export async function prepareLines(
  executor: Executor,
  order: {
    workspaceId: string;
    customer: CustomerRow;
    currency: string;
    /** YYYY-MM-DD: prices valid on this day. */
    onDate: string;
  },
  inputs: readonly OrderLineInput[],
): Promise<PreparedLine[]> {
  const { workspaceId, customer } = order;
  const itemIds = inputs.flatMap((line) => line.itemId ?? []);
  const unitIds = [
    ...new Set(inputs.flatMap((line) => (!line.itemId && line.unitId) || [])),
  ];
  const [items, partNumbers, units] = [
    await loadStockItems(executor, workspaceId, itemIds),
    await customerPartNumbers(executor, customer.id, itemIds),
    new Map(
      (unitIds.length
        ? await executor
            .select({
              id: unitTable.id,
              code: unitTable.code,
              decimals: unitTable.decimals,
            })
            .from(unitTable)
            .where(
              and(
                eq(unitTable.workspaceId, workspaceId),
                inArray(unitTable.id, unitIds),
              ),
            )
        : []
      ).map((unit) => [unit.id, unit]),
    ),
  ];

  const lines = inputs.map((input): PreparedLine => {
    const kind = input.kind ?? "item";
    const itemId = input.itemId ?? null;
    const description = input.description?.trim() ?? "";
    const common = {
      kind,
      unitPrice: checkedDecimal(input.unitPrice ?? "0", "unitPrice"),
      discountPercent: checkedPercent(
        input.discountPercent ?? "0",
        "discountPercent",
      ),
      priceSource: input.priceSource ?? (input.unitPrice ? MANUAL_PRICE : null),
      quoteLineId: input.quoteLineId ?? null,
      note: input.note?.trim() || null,
    };
    if (kind === "charge") {
      if (itemId) bad("itemId: a charge names no item");
      if (!description) bad("description: say what the charge is for");
      if (input.quantity && compareDecimal(input.quantity, "1") !== 0) {
        bad("quantity: a charge is billed once, so its quantity is 1");
      }
      return {
        ...common,
        itemId: null,
        description,
        customerPartNumber: null,
        unitId: null,
        quantity: "1",
        promisedDate: null,
        fulfilment: "stock",
      };
    }
    const quantity = checkedDecimal(input.quantity ?? "1", "quantity", {
      aboveZero: true,
    });
    const goods = {
      ...common,
      quantity,
      promisedDate: input.promisedDate ?? null,
      fulfilment: input.fulfilment ?? ("stock" as const),
    };
    if (!itemId) {
      if (!description) bad("description: say what is being sold");
      const unit = input.unitId ? units.get(input.unitId) : undefined;
      if (input.unitId && !unit) bad("unitId: unit not found");
      if (unit) assertQuantityFitsUnit(quantity, unit);
      return {
        ...goods,
        itemId: null,
        description,
        customerPartNumber: input.customerPartNumber?.trim() || null,
        unitId: unit?.id ?? null,
      };
    }
    const item = items.get(itemId);
    if (!item) bad("itemId: item not found");
    assertQuantityFitsUnit(quantity, {
      code: item.unitCode,
      decimals: item.unitDecimals,
    });
    return {
      ...goods,
      itemId,
      description: description || item.name,
      customerPartNumber:
        input.customerPartNumber?.trim() ||
        partNumbers.get(itemId)?.partNumber ||
        null,
      unitId: item.unitId,
    };
  });

  const unpriced = lines.flatMap((line, index) =>
    line.itemId && inputs[index]?.unitPrice == null
      ? [
          {
            key: String(index),
            itemId: line.itemId,
            quantity: line.quantity,
          },
        ]
      : [],
  );
  const prices = await pricesFor(executor, {
    workspaceId,
    customer,
    currency: order.currency,
    onDate: order.onDate,
    lines: unpriced,
  });
  return lines.map((line, index) => {
    const found = prices.get(String(index));
    return found
      ? { ...line, unitPrice: found.unitPrice, priceSource: found.source }
      : line;
  });
}

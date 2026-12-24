import {
  compareDecimal,
  fitsQuantityColumn,
  isDecimalString,
  roundDecimal,
} from "@margaya/apps";
import { and, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { supplierItemTable, unitTable } from "../database/schema";
import { taxForLine } from "../finance/tax-codes";
import {
  type Executor,
  loadStockItems,
  type StockItem,
  stockItemLabel,
  toItemQuantity,
  unitFactor,
} from "../inventory/catalog";
import { loadWorkspaceTask } from "../record-link/service";
import { bestSupplierPrice } from "../supplier/lookup";
import { assertNotTooLarge, assertQuantityFitsUnit } from "../unit/service";
import type { OrderLineKind } from "./types";

// What a typed order line becomes before it is saved: its item, the unit it
// is bought in with the factor to the item's own unit, and its price.

export type OrderLineInput = {
  /** item (needs itemId), service, or text: something not in Items. */
  kind?: OrderLineKind;
  itemId?: string | null;
  /** Required without an item; the item's name by default. */
  description?: string | null;
  supplierPartNumber?: string | null;
  /** In the purchase unit, as a decimal string above zero. */
  quantity: string;
  /** The purchase unit: the supplier item's, else the item's own. */
  unitId?: string | null;
  /** One purchase unit in the item's own unit; found when left out. */
  conversionFactor?: string | null;
  /** Per purchase unit; the supplier's price list when left out. */
  unitPrice?: string | null;
  setupPrice?: string | null;
  /** Null: the order's own date. */
  requiredDate?: string | null;
  promisedDate?: string | null;
  taskId?: string | null;
  /** Printed on the order, for the supplier. */
  note?: string | null;
  /** A purchase tax code; null clears it, left out keeps it. */
  taxCodeId?: string | null;
};

export type PreparedLine = {
  kind: OrderLineKind;
  itemId: string | null;
  description: string;
  supplierPartNumber: string | null;
  quantity: string;
  unitId: string | null;
  conversionFactor: string;
  unitPrice: string;
  setupPrice: string;
  requiredDate: string | null;
  promisedDate: string | null;
  taskId: string | null;
  note: string | null;
  /** Only when the input named a tax code (or null to clear it). */
  taxCodeId?: string | null;
  taxRate?: string | null;
};

const FACTOR_SCALE = 12;

export function bad(message: string): never {
  throw new HTTPException(400, { message });
}

function decimal(value: string, field: string, options: { zero: boolean }) {
  assertNotTooLarge(value, field);
  if (
    !isDecimalString(value) ||
    value.startsWith("-") ||
    !fitsQuantityColumn(value)
  ) {
    bad(`${field}: a number${options.zero ? "" : " above zero"}`);
  }
  if (!options.zero && compareDecimal(value, "0", FACTOR_SCALE) <= 0) {
    bad(`${field}: a number above zero`);
  }
  return value;
}

/** A price or charge: zero or more, at most 6 (or 4) decimal places. */
export function checkedPrice(value: string, field: string, scale = 6): string {
  decimal(value, field, { zero: true });
  if (compareDecimal(roundDecimal(value, scale), value, FACTOR_SCALE) !== 0) {
    bad(`${field}: at most ${scale} decimal places`);
  }
  return roundDecimal(value, scale);
}

async function supplierItemOf(
  executor: Executor,
  supplierId: string,
  itemId: string,
) {
  const [row] = await executor
    .select()
    .from(supplierItemTable)
    .where(
      and(
        eq(supplierItemTable.supplierId, supplierId),
        eq(supplierItemTable.itemId, itemId),
      ),
    )
    .limit(1);
  return row ?? null;
}

async function loadUnitRow(
  executor: Executor,
  workspaceId: string,
  unitId: string,
) {
  const [unit] = await executor
    .select({ code: unitTable.code, decimals: unitTable.decimals })
    .from(unitTable)
    .where(
      and(eq(unitTable.id, unitId), eq(unitTable.workspaceId, workspaceId)),
    )
    .limit(1);
  if (!unit) bad("Unit not found");
  return unit;
}

/** The purchase unit of an item line and how it converts. */
async function purchaseUnit(
  executor: Executor,
  input: {
    workspaceId: string;
    item: StockItem;
    supplierItem: typeof supplierItemTable.$inferSelect | null;
    unitId?: string | null;
    conversionFactor?: string | null;
  },
): Promise<{ unitId: string; factor: string }> {
  const { item, supplierItem } = input;
  const supplierUnitId = supplierItem?.purchaseUnitId ?? item.unitId;
  const unitId = input.unitId ?? supplierUnitId;
  if (input.conversionFactor) {
    const factor = roundDecimal(
      decimal(input.conversionFactor, "conversionFactor", { zero: false }),
      FACTOR_SCALE,
    );
    if (
      unitId === item.unitId &&
      !supplierItem &&
      compareDecimal(factor, "1", FACTOR_SCALE) !== 0
    ) {
      bad(
        `conversionFactor: ${stockItemLabel(item)} is kept in ${item.unitCode} already, so the factor is 1`,
      );
    }
    return { unitId, factor };
  }
  if (supplierItem && unitId === supplierUnitId) {
    return {
      unitId,
      factor: roundDecimal(supplierItem.conversionFactor, FACTOR_SCALE),
    };
  }
  const factor = await unitFactor(
    executor,
    input.workspaceId,
    unitId,
    item.unitId,
  );
  if (!factor) {
    const unit = await loadUnitRow(executor, input.workspaceId, unitId);
    bad(
      `conversionFactor: say how many ${item.unitCode} one ${unit.code} of ${stockItemLabel(item)} holds`,
    );
  }
  return { unitId, factor };
}

/**
 * Checks a line and fills what was left out. Ids of another workspace are
 * simply "not found". Throws 400 with the field's name.
 */
export async function prepareLine(
  executor: Executor,
  order: {
    workspaceId: string;
    supplierId: string;
    currency: string;
    /** Prices valid on this day. */
    date: string;
  },
  input: OrderLineInput,
): Promise<PreparedLine> {
  const { workspaceId } = order;
  const itemId = input.itemId ?? null;
  const kind = input.kind ?? (itemId ? "item" : "text");
  if (kind === "item" && !itemId) bad("itemId: choose an item");
  if (kind === "text" && itemId) {
    bad("itemId: a typed-in line names no item");
  }
  const quantity = roundDecimal(
    decimal(input.quantity, "quantity", { zero: false }),
  );
  if (compareDecimal(quantity, "0") <= 0) {
    bad("quantity: a number above zero");
  }
  if (compareDecimal(quantity, input.quantity, FACTOR_SCALE) !== 0) {
    bad("quantity: at most 6 decimal places");
  }
  if (
    input.taskId &&
    !(await loadWorkspaceTask(executor, workspaceId, input.taskId))
  ) {
    bad("taskId: task not found");
  }

  const common = {
    kind,
    quantity,
    setupPrice: checkedPrice(input.setupPrice ?? "0", "setupPrice", 4),
    requiredDate: input.requiredDate ?? null,
    promisedDate: input.promisedDate ?? null,
    taskId: input.taskId ?? null,
    note: input.note?.trim() || null,
    // Picking a code (again) copies its rate today.
    ...(input.taxCodeId !== undefined
      ? await taxForLine(executor, workspaceId, input.taxCodeId, "purchase")
      : {}),
  };
  const description = input.description?.trim() ?? "";

  if (!itemId) {
    if (!description) bad("description: say what is being bought");
    if (input.unitId) {
      const unit = await loadUnitRow(executor, workspaceId, input.unitId);
      assertQuantityFitsUnit(quantity, unit);
    }
    return {
      ...common,
      itemId: null,
      description,
      supplierPartNumber: input.supplierPartNumber?.trim() || null,
      unitId: input.unitId ?? null,
      conversionFactor: "1",
      unitPrice: checkedPrice(input.unitPrice ?? "0", "unitPrice"),
    };
  }

  const item = (await loadStockItems(executor, workspaceId, [itemId])).get(
    itemId,
  );
  if (!item) bad("itemId: item not found");
  const supplierItem = await supplierItemOf(executor, order.supplierId, itemId);
  const { unitId, factor } = await purchaseUnit(executor, {
    workspaceId,
    item,
    supplierItem,
    unitId: input.unitId,
    conversionFactor: input.conversionFactor,
  });
  // Refuses half a box of countable pieces before it is ordered.
  await toItemQuantity(executor, {
    workspaceId,
    item,
    quantity,
    unitId,
    factor,
  });
  let unitPrice = input.unitPrice ?? null;
  const supplierUnitId = supplierItem?.purchaseUnitId ?? item.unitId;
  if (unitPrice === null && unitId === supplierUnitId) {
    // The price list is per supplier unit; another unit gets no guess.
    const best = await bestSupplierPrice(executor, {
      supplierId: order.supplierId,
      itemId,
      quantity,
      currency: order.currency,
      date: order.date,
    });
    unitPrice = best?.unitPrice ?? null;
  }
  return {
    ...common,
    itemId,
    description: description || item.name,
    supplierPartNumber:
      input.supplierPartNumber?.trim() ||
      supplierItem?.supplierPartNumber ||
      null,
    unitId,
    conversionFactor: factor,
    unitPrice: checkedPrice(unitPrice ?? "0", "unitPrice"),
  };
}

/** The line's quantity in the item's own unit (or as is without an item). */
export function inItemUnit(
  executor: Executor,
  workspaceId: string,
  item: StockItem,
  line: { unitId: string | null; conversionFactor: string },
  quantity: string,
): Promise<string> {
  return toItemQuantity(executor, {
    workspaceId,
    item,
    quantity,
    unitId: line.unitId,
    factor: roundDecimal(line.conversionFactor, FACTOR_SCALE),
  }).then((result) => result.quantity);
}

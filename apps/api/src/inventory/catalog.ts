import {
  conversionPath,
  decimalPlaces,
  QUANTITY_SCALE,
  roundDecimal,
  scaleByFactors,
} from "@margaya/apps";
import { and, eq, inArray } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import type db from "../database";
import {
  inventoryLocationTable,
  inventorySettingsTable,
  inventorySiteSettingsTable,
  itemTable,
  type NegativeStockMode,
  registerItemTable,
  siteTable,
  unitConversionTable,
  unitTable,
} from "../database/schema";
import { assertQuantityFitsUnit } from "../unit/service";
import type { Transaction } from "../utils/posting";

// Reads every stock write needs: items with their unit, bins with their
// site, the stock settings, and quantities turned into the item's own unit.
// Each read is limited to the workspace, so an id of another workspace is
// simply missing.

export type Executor = typeof db | Transaction;

export type StockItem = {
  id: string;
  number: string;
  revision: string;
  name: string;
  kind: string;
  tracking: "none" | "quantity" | "batch" | "serial";
  active: boolean;
  revisionStatus: string;
  categoryId: string | null;
  unitId: string;
  unitCode: string;
  unitDecimals: number;
  unitDimension: string;
};

export function stockItemLabel(
  item: Pick<StockItem, "number" | "revision">,
): string {
  return item.revision ? `${item.number} ${item.revision}` : item.number;
}

export async function loadStockItems(
  executor: Executor,
  workspaceId: string,
  itemIds: Iterable<string>,
): Promise<Map<string, StockItem>> {
  const ids = [...new Set(itemIds)];
  if (ids.length === 0) return new Map();
  const rows = await executor
    .select({
      id: itemTable.id,
      number: itemTable.number,
      revision: itemTable.revision,
      name: itemTable.name,
      kind: itemTable.kind,
      tracking: itemTable.tracking,
      active: itemTable.active,
      revisionStatus: itemTable.revisionStatus,
      categoryId: itemTable.categoryId,
      unitId: itemTable.unitId,
      unitCode: unitTable.code,
      unitDecimals: unitTable.decimals,
      unitDimension: unitTable.dimension,
    })
    .from(itemTable)
    .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
    .where(
      and(eq(itemTable.workspaceId, workspaceId), inArray(itemTable.id, ids)),
    );
  return new Map(rows.map((row) => [row.id, row]));
}

export type StockBin = {
  id: string;
  code: string;
  name: string;
  parentId: string | null;
  siteId: string;
  nettable: boolean;
  storageTypes: string[];
  active: boolean;
};

export async function loadBins(
  executor: Executor,
  workspaceId: string,
  binIds: Iterable<string>,
): Promise<Map<string, StockBin>> {
  const ids = [...new Set(binIds)];
  if (ids.length === 0) return new Map();
  const rows = await executor
    .select({
      id: registerItemTable.id,
      code: registerItemTable.code,
      name: registerItemTable.name,
      parentId: registerItemTable.parentId,
      siteId: inventoryLocationTable.siteId,
      nettable: inventoryLocationTable.nettable,
      storageTypes: inventoryLocationTable.storageTypes,
      active: inventoryLocationTable.active,
    })
    .from(inventoryLocationTable)
    .innerJoin(
      registerItemTable,
      eq(registerItemTable.id, inventoryLocationTable.registerItemId),
    )
    .where(
      and(
        eq(inventoryLocationTable.workspaceId, workspaceId),
        inArray(inventoryLocationTable.registerItemId, ids),
      ),
    );
  return new Map(rows.map((row) => [row.id, row]));
}

/** Sites of the workspace, by id; archived ones are marked. */
export async function loadStockSites(
  executor: Executor,
  workspaceId: string,
  siteIds: Iterable<string>,
): Promise<
  Map<string, { id: string; code: string; name: string; archived: boolean }>
> {
  const ids = [...new Set(siteIds)];
  if (ids.length === 0) return new Map();
  const rows = await executor
    .select({
      id: siteTable.id,
      code: siteTable.code,
      name: siteTable.name,
      archivedAt: siteTable.archivedAt,
    })
    .from(siteTable)
    .where(
      and(eq(siteTable.workspaceId, workspaceId), inArray(siteTable.id, ids)),
    );
  return new Map(
    rows.map(({ archivedAt, ...row }) => [
      row.id,
      { ...row, archived: archivedAt !== null },
    ]),
  );
}

export type StockSettings = {
  defaultNegativeStock: NegativeStockMode;
  overShipmentTolerancePct: string;
  overShipmentWithinTolerance: "warn" | "silent";
  approvalProjectId: string | null;
};

/** The workspace's stock settings, or the defaults before anyone saved. */
export async function loadStockSettings(
  executor: Executor,
  workspaceId: string,
): Promise<StockSettings> {
  const [row] = await executor
    .select()
    .from(inventorySettingsTable)
    .where(eq(inventorySettingsTable.workspaceId, workspaceId))
    .limit(1);
  return {
    defaultNegativeStock: row?.defaultNegativeStock ?? "block",
    overShipmentTolerancePct: roundDecimal(
      row?.overShipmentTolerancePct ?? "0",
      3,
    ),
    overShipmentWithinTolerance: row?.overShipmentWithinTolerance ?? "warn",
    approvalProjectId: row?.approvalProjectId ?? null,
  };
}

/** The negative-stock rule of each site: its own, else the workspace's. */
export async function negativeStockModes(
  executor: Executor,
  workspaceId: string,
  siteIds: Iterable<string>,
): Promise<Map<string, NegativeStockMode>> {
  const ids = [...new Set(siteIds)];
  if (ids.length === 0) return new Map();
  const { defaultNegativeStock } = await loadStockSettings(
    executor,
    workspaceId,
  );
  const rows = await executor
    .select({
      siteId: inventorySiteSettingsTable.siteId,
      negativeStock: inventorySiteSettingsTable.negativeStock,
    })
    .from(inventorySiteSettingsTable)
    .where(
      and(
        eq(inventorySiteSettingsTable.workspaceId, workspaceId),
        inArray(inventorySiteSettingsTable.siteId, ids),
      ),
    );
  const own = new Map(rows.map((row) => [row.siteId, row.negativeStock]));
  return new Map(ids.map((id) => [id, own.get(id) ?? defaultNegativeStock]));
}

const FACTOR_SCALE = 12;

/**
 * One `fromUnitId` in `toUnitId`, or null when the workspace holds no
 * conversion between them.
 */
export async function unitFactor(
  executor: Executor,
  workspaceId: string,
  fromUnitId: string,
  toUnitId: string,
): Promise<string | null> {
  if (fromUnitId === toUnitId) return "1";
  const conversions = await executor
    .select({
      fromUnitId: unitConversionTable.fromUnitId,
      toUnitId: unitConversionTable.toUnitId,
      factor: unitConversionTable.factor,
    })
    .from(unitConversionTable)
    .where(eq(unitConversionTable.workspaceId, workspaceId));
  const path = conversionPath(fromUnitId, toUnitId, conversions);
  return path ? scaleByFactors("1", path, FACTOR_SCALE) : null;
}

export type ItemQuantity = {
  /** In the item's own unit, scale 6. */
  quantity: string;
  /** What was typed and its unit; null when it was the item's own unit. */
  enteredQuantity: string | null;
  enteredUnitId: string | null;
  conversionFactor: string;
};

/**
 * A typed quantity in the item's own unit. `factor` fixes the conversion (a
 * supplier's pack size); without it the workspace's unit conversions decide.
 * Countable items must come out whole: 400, never a silent rounding.
 */
export async function toItemQuantity(
  executor: Executor,
  input: {
    workspaceId: string;
    item: StockItem;
    quantity: string;
    unitId?: string | null;
    factor?: string | null;
  },
): Promise<ItemQuantity> {
  const { item } = input;
  const unitId = input.unitId ?? item.unitId;
  if (unitId === item.unitId && !input.factor) {
    assertQuantityFitsUnit(input.quantity, {
      code: item.unitCode,
      decimals: item.unitDecimals,
    });
    return {
      quantity: roundDecimal(input.quantity),
      enteredQuantity: null,
      enteredUnitId: null,
      conversionFactor: "1",
    };
  }
  const [unit] = await executor
    .select({ code: unitTable.code, decimals: unitTable.decimals })
    .from(unitTable)
    .where(
      and(
        eq(unitTable.id, unitId),
        eq(unitTable.workspaceId, input.workspaceId),
      ),
    )
    .limit(1);
  if (!unit) throw new HTTPException(400, { message: "Unit not found" });
  assertQuantityFitsUnit(input.quantity, unit);
  const factor =
    input.factor ??
    (await unitFactor(executor, input.workspaceId, unitId, item.unitId));
  if (!factor) {
    throw new HTTPException(400, {
      message: `There is no conversion from ${unit.code} to ${item.unitCode}, the unit of ${stockItemLabel(item)}`,
    });
  }
  const quantity = scaleByFactors(input.quantity, [{ factor }]);
  if (
    item.unitDimension === "count" &&
    decimalPlaces(quantity) > item.unitDecimals
  ) {
    throw new HTTPException(400, {
      message: `${input.quantity} ${unit.code} is ${quantity} ${item.unitCode} of ${stockItemLabel(item)}, which is not a whole quantity`,
    });
  }
  return {
    quantity: roundDecimal(quantity, QUANTITY_SCALE),
    enteredQuantity: roundDecimal(input.quantity),
    enteredUnitId: unitId,
    conversionFactor: factor,
  };
}

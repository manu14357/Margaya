import { addDecimal } from "@margaya/apps";
import { and, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  inventoryItemSettingsTable,
  itemPlanningTable,
  itemTable,
  type PlanningPolicy,
  planningSettingsTable,
  siteTable,
  unitTable,
} from "../database/schema";
import { publishEvent } from "../events";
import type { Executor } from "../inventory/catalog";
import { assertQuantityFitsUnit } from "../unit/service";
import { publishPlanningChange } from "./platform";
import { PLANNING_SETTINGS_EVENT, type PlanningSettingsEvent } from "./types";

// The workspace's planning settings and each item's planning at a site.
// Inventory keeps the reorder point (its minimum), maximum, reorder quantity
// and lead time; planning reads them and keeps the rest here.

export type PlanningSettings = {
  horizonWeeks: number;
  defaultLeadTimeDays: number;
  timeFenceDays: number;
  toleranceDays: number;
  nightlyRun: boolean;
};

export const DEFAULT_PLANNING_SETTINGS: PlanningSettings = {
  horizonWeeks: 26,
  defaultLeadTimeDays: 7,
  timeFenceDays: 0,
  toleranceDays: 7,
  nightlyRun: false,
};

export async function loadPlanningSettings(
  executor: Executor,
  workspaceId: string,
): Promise<PlanningSettings> {
  const [row] = await executor
    .select()
    .from(planningSettingsTable)
    .where(eq(planningSettingsTable.workspaceId, workspaceId))
    .limit(1);
  if (!row) return { ...DEFAULT_PLANNING_SETTINGS };
  return {
    horizonWeeks: row.horizonWeeks,
    defaultLeadTimeDays: row.defaultLeadTimeDays,
    timeFenceDays: row.timeFenceDays,
    toleranceDays: row.toleranceDays,
    nightlyRun: row.nightlyRun,
  };
}

export async function savePlanningSettings(
  workspaceId: string,
  userId: string,
  patch: Partial<PlanningSettings>,
): Promise<PlanningSettings> {
  const before = await loadPlanningSettings(db, workspaceId);
  const after = { ...before };
  for (const key of Object.keys(DEFAULT_PLANNING_SETTINGS) as Array<
    keyof PlanningSettings
  >) {
    const value = patch[key];
    if (value !== undefined) (after as Record<string, unknown>)[key] = value;
  }
  const changed = (Object.keys(after) as Array<keyof PlanningSettings>).filter(
    (key) => after[key] !== before[key],
  );
  await db
    .insert(planningSettingsTable)
    .values({ workspaceId, ...after, updatedBy: userId })
    .onConflictDoUpdate({
      target: planningSettingsTable.workspaceId,
      set: { ...after, updatedBy: userId },
    });
  if (changed.length > 0) {
    await publishEvent(PLANNING_SETTINGS_EVENT, {
      workspaceId,
      userId,
      changed,
    } satisfies PlanningSettingsEvent);
  }
  await publishPlanningChange({ workspaceId, recordType: "planning_settings" });
  return after;
}

// --- one item at one site -------------------------------------------------

export type ItemPlanning = {
  itemId: string;
  siteId: string;
  policy: PlanningPolicy;
  safetyStock: string | null;
  minOrderQuantity: string | null;
  orderMultiple: string | null;
  periodWeeks: number | null;
  timeFenceDays: number | null;
  /** From Inventory: its minimum, maximum, reorder quantity, lead time. */
  reorderPoint: string | null;
  maxQuantity: string | null;
  reorderQuantity: string | null;
  leadTimeDays: number | null;
};

export type ItemPlanningPatch = Partial<
  Pick<
    ItemPlanning,
    | "policy"
    | "safetyStock"
    | "minOrderQuantity"
    | "orderMultiple"
    | "periodWeeks"
    | "timeFenceDays"
  >
>;

const amount = (value: string | null) =>
  value === null ? null : addDecimal(value, "0");

async function planningItem(workspaceId: string, itemId: string) {
  const [item] = await db
    .select({
      id: itemTable.id,
      kind: itemTable.kind,
      unitCode: unitTable.code,
      unitDecimals: unitTable.decimals,
    })
    .from(itemTable)
    .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
    .where(
      and(eq(itemTable.id, itemId), eq(itemTable.workspaceId, workspaceId)),
    )
    .limit(1);
  if (!item || item.kind === "service") {
    throw new HTTPException(404, { message: "Item not found" });
  }
  return item;
}

async function planningSite(workspaceId: string, siteId: string) {
  const [site] = await db
    .select({ id: siteTable.id })
    .from(siteTable)
    .where(
      and(eq(siteTable.id, siteId), eq(siteTable.workspaceId, workspaceId)),
    )
    .limit(1);
  if (!site) throw new HTTPException(404, { message: "Site not found" });
}

export async function loadItemPlanning(
  workspaceId: string,
  itemId: string,
  siteId: string,
): Promise<ItemPlanning> {
  await planningItem(workspaceId, itemId);
  await planningSite(workspaceId, siteId);
  const [own] = await db
    .select()
    .from(itemPlanningTable)
    .where(
      and(
        eq(itemPlanningTable.itemId, itemId),
        eq(itemPlanningTable.siteId, siteId),
      ),
    )
    .limit(1);
  const [stock] = await db
    .select()
    .from(inventoryItemSettingsTable)
    .where(
      and(
        eq(inventoryItemSettingsTable.itemId, itemId),
        eq(inventoryItemSettingsTable.siteId, siteId),
      ),
    )
    .limit(1);
  return {
    itemId,
    siteId,
    policy: own?.policy ?? "lot_for_lot",
    safetyStock: amount(own?.safetyStock ?? null),
    minOrderQuantity: amount(own?.minOrderQuantity ?? null),
    orderMultiple: amount(own?.orderMultiple ?? null),
    periodWeeks: own?.periodWeeks ?? null,
    timeFenceDays: own?.timeFenceDays ?? null,
    reorderPoint: amount(stock?.minQuantity ?? null),
    maxQuantity: amount(stock?.maxQuantity ?? null),
    reorderQuantity: amount(stock?.reorderQuantity ?? null),
    leadTimeDays: stock?.leadTimeDays ?? null,
  };
}

export async function saveItemPlanning(input: {
  workspaceId: string;
  itemId: string;
  siteId: string;
  userId: string;
  patch: ItemPlanningPatch;
}): Promise<ItemPlanning> {
  const { workspaceId, itemId, siteId, userId, patch } = input;
  const item = await planningItem(workspaceId, itemId);
  await planningSite(workspaceId, siteId);
  for (const quantity of [
    patch.safetyStock,
    patch.minOrderQuantity,
    patch.orderMultiple,
  ]) {
    if (quantity) {
      assertQuantityFitsUnit(quantity, {
        code: item.unitCode,
        decimals: item.unitDecimals,
      });
    }
  }
  const current = await loadItemPlanning(workspaceId, itemId, siteId);
  const next = {
    policy: patch.policy ?? current.policy,
    safetyStock:
      patch.safetyStock === undefined ? current.safetyStock : patch.safetyStock,
    minOrderQuantity:
      patch.minOrderQuantity === undefined
        ? current.minOrderQuantity
        : patch.minOrderQuantity,
    orderMultiple:
      patch.orderMultiple === undefined
        ? current.orderMultiple
        : patch.orderMultiple,
    periodWeeks:
      patch.periodWeeks === undefined ? current.periodWeeks : patch.periodWeeks,
    timeFenceDays:
      patch.timeFenceDays === undefined
        ? current.timeFenceDays
        : patch.timeFenceDays,
  };
  if (next.policy === "period" && !next.periodWeeks) {
    throw new HTTPException(400, {
      message: "periodWeeks: say how many weeks one order covers",
    });
  }
  if (next.policy === "fixed" && !current.reorderQuantity) {
    throw new HTTPException(400, {
      message:
        "policy: a fixed quantity needs the item's reorder quantity, set in Inventory",
    });
  }
  if (
    next.policy === "reorder_point" &&
    !current.reorderPoint &&
    !next.safetyStock
  ) {
    throw new HTTPException(400, {
      message:
        "policy: a reorder point needs the item's minimum, set in Inventory",
    });
  }
  await db
    .insert(itemPlanningTable)
    .values({ itemId, siteId, workspaceId, ...next, updatedBy: userId })
    .onConflictDoUpdate({
      target: [itemPlanningTable.itemId, itemPlanningTable.siteId],
      set: { ...next, updatedBy: userId },
    });
  await publishPlanningChange({
    workspaceId,
    recordType: "item_planning",
    recordId: itemId,
  });
  return loadItemPlanning(workspaceId, itemId, siteId);
}

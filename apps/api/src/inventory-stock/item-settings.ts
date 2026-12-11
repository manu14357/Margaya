import { addDecimal, compareDecimal } from "@margaya/apps";
import { and, eq, isNull, ne, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  inspectionChecklistTable,
  inventoryItemSettingsTable,
  itemTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { loadBins, loadStockItems, loadStockSites } from "../inventory/catalog";
import { notStockedProblem } from "../inventory/ledger";
import { recordEvent } from "../inventory/platform";
import {
  INVENTORY_CHANGED_EVENT,
  STOCK_SETTINGS_CHANGED,
} from "../inventory/types";
import { ITEM_RECORD_TYPE } from "../item/types";
import { diffFields } from "../record-event";
import { assertQuantityFitsUnit } from "../unit/service";
import { STOCK_ITEM_NOT_FOUND } from "./levels";
import { assertTaskProject } from "./refill-tasks";
import { checkMinimums } from "./reorder";

// Planning numbers of one item at one site: minimum, maximum, order
// quantity, lead time, the usual location, and what a receipt does.

export type ItemSettingsPatch = {
  minQuantity?: string | null;
  maxQuantity?: string | null;
  reorderQuantity?: string | null;
  leadTimeDays?: number | null;
  defaultBinId?: string | null;
  reorderProjectId?: string | null;
  inspectOnReceipt?: boolean;
  inspectionChecklistId?: string | null;
};

const HISTORY_FIELDS = [
  "minQuantity",
  "maxQuantity",
  "reorderQuantity",
  "leadTimeDays",
  "inspectOnReceipt",
  "defaultBin",
] as const;

function bad(message: string): never {
  throw new HTTPException(400, { message });
}

const amountOrNull = (value: string | null) =>
  value === null ? null : addDecimal(value, "0");

export async function updateItemSettings(input: {
  workspaceId: string;
  itemId: string;
  siteId: string;
  userId: string;
  hiddenProjectIds: readonly string[];
  patch: ItemSettingsPatch;
}) {
  const { workspaceId, itemId, siteId, userId, patch } = input;
  const item = (await loadStockItems(db, workspaceId, [itemId])).get(itemId);
  if (!item) throw new HTTPException(404, { message: STOCK_ITEM_NOT_FOUND });
  const site = (await loadStockSites(db, workspaceId, [siteId])).get(siteId);
  if (!site) throw new HTTPException(404, { message: "Site not found" });
  if (site.archived) bad("This site is archived");
  const notStocked = notStockedProblem(item);
  if (notStocked) bad(notStocked.message);
  for (const quantity of [
    patch.minQuantity,
    patch.maxQuantity,
    patch.reorderQuantity,
  ]) {
    if (quantity) {
      assertQuantityFitsUnit(quantity, {
        code: item.unitCode,
        decimals: item.unitDecimals,
      });
    }
  }
  if (patch.defaultBinId) {
    const bin = (await loadBins(db, workspaceId, [patch.defaultBinId])).get(
      patch.defaultBinId,
    );
    if (!bin) bad("Stock location not found");
    if (bin.siteId !== siteId) bad(`${bin.code} belongs to another site`);
    if (!bin.active) bad(`${bin.code} is turned off`);
  }
  if (patch.reorderProjectId) {
    await assertTaskProject(
      workspaceId,
      patch.reorderProjectId,
      input.hiddenProjectIds,
    );
  }
  if (patch.inspectionChecklistId) {
    const [checklist] = await db
      .select({ projectId: inspectionChecklistTable.projectId })
      .from(inspectionChecklistTable)
      .where(
        and(
          eq(inspectionChecklistTable.id, patch.inspectionChecklistId),
          eq(inspectionChecklistTable.workspaceId, workspaceId),
          isNull(inspectionChecklistTable.archivedAt),
        ),
      )
      .limit(1);
    if (!checklist || input.hiddenProjectIds.includes(checklist.projectId)) {
      bad("Inspection checklist not found");
    }
  }
  await db.transaction(async (tx) => {
    const key = and(
      eq(inventoryItemSettingsTable.itemId, itemId),
      eq(inventoryItemSettingsTable.siteId, siteId),
    );
    await tx
      .insert(inventoryItemSettingsTable)
      .values({ itemId, siteId, workspaceId })
      .onConflictDoNothing();
    const [before] = await tx
      .select()
      .from(inventoryItemSettingsTable)
      .where(key)
      .for("update");
    if (!before)
      throw new HTTPException(404, { message: STOCK_ITEM_NOT_FOUND });
    const pick = <K extends keyof ItemSettingsPatch & keyof typeof before>(
      field: K,
    ) => (patch[field] === undefined ? before[field] : patch[field]);
    const after = {
      minQuantity: pick("minQuantity") as string | null,
      maxQuantity: pick("maxQuantity") as string | null,
      reorderQuantity: pick("reorderQuantity") as string | null,
      leadTimeDays: pick("leadTimeDays") as number | null,
      defaultBinId: pick("defaultBinId") as string | null,
      reorderProjectId: pick("reorderProjectId") as string | null,
      inspectOnReceipt: pick("inspectOnReceipt") as boolean,
      inspectionChecklistId: pick("inspectionChecklistId") as string | null,
    };
    if (
      after.minQuantity !== null &&
      after.maxQuantity !== null &&
      compareDecimal(after.maxQuantity, after.minQuantity) < 0
    ) {
      bad("The maximum can't be below the minimum");
    }
    await tx
      .update(inventoryItemSettingsTable)
      .set({ ...after, updatedBy: userId })
      .where(key);
    const bins = await loadBins(
      tx,
      workspaceId,
      [before.defaultBinId, after.defaultBinId].flatMap((id) => id ?? []),
    );
    const shown = (row: typeof after) => ({
      minQuantity: amountOrNull(row.minQuantity),
      maxQuantity: amountOrNull(row.maxQuantity),
      reorderQuantity: amountOrNull(row.reorderQuantity),
      leadTimeDays: row.leadTimeDays,
      inspectOnReceipt: row.inspectOnReceipt,
      defaultBin: row.defaultBinId
        ? (bins.get(row.defaultBinId)?.code ?? null)
        : null,
    });
    const changes = diffFields(shown(before), shown(after), HISTORY_FIELDS);
    if (Object.keys(changes).length > 0) {
      await recordEvent(tx, {
        workspaceId,
        recordType: ITEM_RECORD_TYPE,
        recordId: itemId,
        action: STOCK_SETTINGS_CHANGED,
        actorId: userId,
        changes: { site: site.name, ...changes },
      });
    }
  });
  // New numbers are judged at once, so the list and the task agree with them.
  await checkMinimums({ workspaceId, itemIds: [itemId], siteIds: [siteId] });
  await publishEvent(INVENTORY_CHANGED_EVENT, { workspaceId });
}

/**
 * A newly released revision takes over the planning of the one it replaces,
 * unless it has its own. Quantities stay behind when the unit changed.
 */
export async function carryPlanning(workspaceId: string, itemId: string) {
  const [item] = await db
    .select({
      id: itemTable.id,
      number: itemTable.number,
      kind: itemTable.kind,
      unitId: itemTable.unitId,
    })
    .from(itemTable)
    .where(
      and(
        eq(itemTable.id, itemId),
        eq(itemTable.workspaceId, workspaceId),
        eq(itemTable.isCurrentRevision, true),
        eq(itemTable.tracking, "quantity"),
      ),
    )
    .limit(1);
  if (!item) return;
  const rows = await db
    .select({ settings: inventoryItemSettingsTable, unitId: itemTable.unitId })
    .from(inventoryItemSettingsTable)
    .innerJoin(itemTable, eq(itemTable.id, inventoryItemSettingsTable.itemId))
    .where(
      and(
        eq(itemTable.workspaceId, workspaceId),
        eq(itemTable.kind, item.kind),
        sql`lower(${itemTable.number}) = lower(${item.number})`,
        ne(itemTable.id, item.id),
        sql`not exists (select 1 from inventory_item_settings own where own.item_id = ${item.id})`,
      ),
    )
    .orderBy(sql`${inventoryItemSettingsTable.updatedAt} desc`);
  const source = rows[0]?.settings.itemId;
  const carried = rows.filter((row) => row.settings.itemId === source);
  if (carried.length === 0) return;
  await db
    .insert(inventoryItemSettingsTable)
    .values(
      carried.map(({ settings, unitId }) => ({
        itemId: item.id,
        siteId: settings.siteId,
        workspaceId,
        defaultBinId: settings.defaultBinId,
        ...(unitId === item.unitId
          ? {
              minQuantity: settings.minQuantity,
              maxQuantity: settings.maxQuantity,
              reorderQuantity: settings.reorderQuantity,
            }
          : {}),
        // The order under way covers the new revision too.
        reorderTaskId: settings.reorderTaskId,
        belowMinimumSince: settings.belowMinimumSince,
        leadTimeDays: settings.leadTimeDays,
        reorderProjectId: settings.reorderProjectId,
        inspectOnReceipt: settings.inspectOnReceipt,
        inspectionChecklistId: settings.inspectionChecklistId,
        updatedBy: settings.updatedBy,
      })),
    )
    .onConflictDoNothing();
  await checkMinimums({
    workspaceId,
    itemIds: [item.id, ...(source ? [source] : [])],
  });
}

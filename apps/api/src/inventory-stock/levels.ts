import { addDecimal, compareDecimal } from "@margaya/apps";
import {
  and,
  asc,
  eq,
  inArray,
  isNotNull,
  ne,
  type SQL,
  sql,
} from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  inspectionChecklistTable,
  inventoryBalanceTable,
  inventoryItemSettingsTable,
  inventoryLocationTable,
  itemCategoryTable,
  itemTable,
  lotTable,
  projectTable,
  registerItemTable,
  siteTable,
  unitTable,
} from "../database/schema";
import {
  availableSumOn,
  expiredSumOn,
  onHandSum,
  stockLevels,
} from "../inventory/balances";
import { withUnreadTasks } from "../project/visibility";
import type { CellValue } from "../task-export/encoders/cell";
import { workspaceToday } from "../utils/timezone";
import { decodeCursor, encodeCursor } from "./cursor";
import { binPathSql } from "./locations";
import { numberCell } from "./movements";
import { itemTextMatch, stockableItem } from "./options";
import { taskLabels } from "./refill-tasks";
import { DEFAULT_PAGE, MAX_BINS_PER_ITEM, type StockView } from "./types";

// Reading stock by item. A page of items is found first, by key, then one
// grouped query adds its stock and one its planning numbers, so a page costs
// the same with ten items or a hundred thousand.

export const STOCK_ITEM_NOT_FOUND = "Item not found";

function viewCondition(
  workspaceId: string,
  view: StockView,
  siteId?: string,
): SQL | undefined {
  const balanceSite = siteId
    ? sql`and ${inventoryBalanceTable.siteId} = ${siteId}`
    : sql``;
  if (view === "in_stock") {
    return sql`exists (select 1 from ${inventoryBalanceTable} where ${inventoryBalanceTable.itemId} = ${itemTable.id} ${balanceSite} and ${inventoryBalanceTable.onHand} <> 0)`;
  }
  // Both lists are short in a long table: read them once from their own
  // partial index instead of probing every item.
  if (view === "negative") {
    return sql`${itemTable.id} in (select ${inventoryBalanceTable.itemId} from ${inventoryBalanceTable} where ${inventoryBalanceTable.workspaceId} = ${workspaceId} ${balanceSite} and ${inventoryBalanceTable.onHand} < 0)`;
  }
  if (view === "below") {
    const settingsSite = siteId
      ? sql`and ${inventoryItemSettingsTable.siteId} = ${siteId}`
      : sql``;
    return sql`${itemTable.id} in (select ${inventoryItemSettingsTable.itemId} from ${inventoryItemSettingsTable} where ${inventoryItemSettingsTable.workspaceId} = ${workspaceId} ${settingsSite} and ${inventoryItemSettingsTable.belowMinimumSince} is not null)`;
  }
  return undefined;
}

type StockFilters = {
  workspaceId: string;
  q?: string;
  siteId?: string;
  categoryId?: string;
  view?: StockView;
};

/** One page of the items a list of stock shows, by number. */
async function stockItemPage(
  input: StockFilters & { cursor?: string; limit: number },
) {
  const { limit } = input;
  const after = input.cursor ? decodeCursor(input.cursor, 4) : null;
  const sortNumber = sql<string>`lower(${itemTable.number})`;
  const rows = await db
    .select({
      id: itemTable.id,
      number: itemTable.number,
      revision: itemTable.revision,
      name: itemTable.name,
      kind: itemTable.kind,
      sortKey: sortNumber,
      unitId: unitTable.id,
      unitCode: unitTable.code,
      unitDecimals: unitTable.decimals,
      categoryId: itemCategoryTable.id,
      categoryName: itemCategoryTable.name,
    })
    .from(itemTable)
    .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
    .leftJoin(itemCategoryTable, eq(itemCategoryTable.id, itemTable.categoryId))
    .where(
      and(
        eq(itemTable.workspaceId, input.workspaceId),
        stockableItem(),
        itemTextMatch(input.q),
        input.categoryId
          ? eq(itemTable.categoryId, input.categoryId)
          : undefined,
        viewCondition(input.workspaceId, input.view ?? "all", input.siteId),
        after
          ? sql`(lower(${itemTable.number}), ${itemTable.kind}, ${itemTable.revision}, ${itemTable.id}) > (${after[0]}, ${after[1]}, ${after[2]}, ${after[3]})`
          : undefined,
      ),
    )
    .orderBy(
      asc(sortNumber),
      asc(itemTable.kind),
      asc(itemTable.revision),
      asc(itemTable.id),
    )
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    page,
    nextCursor:
      rows.length > limit && last
        ? encodeCursor([last.sortKey, last.kind, last.revision, last.id])
        : null,
  };
}

export async function listStock(
  input: StockFilters & { cursor?: string; limit?: number },
) {
  const { page, nextCursor } = await stockItemPage({
    ...input,
    limit: input.limit ?? DEFAULT_PAGE,
  });
  const itemIds = page.map((row) => row.id);
  const [levels, minimums] = await Promise.all([
    stockLevels(db, {
      workspaceId: input.workspaceId,
      itemIds,
      siteId: input.siteId,
    }),
    itemIds.length === 0
      ? []
      : db
          .select({
            itemId: inventoryItemSettingsTable.itemId,
            minQuantity: inventoryItemSettingsTable.minQuantity,
            siteId: siteTable.id,
            siteCode: siteTable.code,
            siteName: siteTable.name,
          })
          .from(inventoryItemSettingsTable)
          .innerJoin(
            siteTable,
            eq(siteTable.id, inventoryItemSettingsTable.siteId),
          )
          .where(
            and(
              inArray(inventoryItemSettingsTable.itemId, itemIds),
              isNotNull(inventoryItemSettingsTable.minQuantity),
              input.siteId
                ? eq(inventoryItemSettingsTable.siteId, input.siteId)
                : undefined,
            ),
          )
          .orderBy(asc(siteTable.name)),
  ]);
  return {
    items: page.map((row) => {
      const own = levels.filter((level) => level.itemId === row.id);
      const mins = minimums.filter((entry) => entry.itemId === row.id);
      const availableAt = (siteId: string) =>
        own.find((level) => level.siteId === siteId)?.available ?? "0";
      return {
        id: row.id,
        number: row.number,
        revision: row.revision,
        name: row.name,
        kind: row.kind,
        unit: {
          id: row.unitId,
          code: row.unitCode,
          decimals: row.unitDecimals,
        },
        category: row.categoryId
          ? { id: row.categoryId, name: row.categoryName ?? "" }
          : null,
        onHand: own.reduce((sum, level) => addDecimal(sum, level.onHand), "0"),
        available: own.reduce(
          (sum, level) => addDecimal(sum, level.available),
          "0",
        ),
        expired: own.reduce(
          (sum, level) => addDecimal(sum, level.expired),
          "0",
        ),
        minQuantity:
          mins.length === 1 && mins[0]?.minQuantity
            ? addDecimal(mins[0].minQuantity, "0")
            : null,
        belowSites: mins
          .filter(
            (entry) =>
              compareDecimal(
                availableAt(entry.siteId),
                entry.minQuantity ?? "0",
              ) < 0,
          )
          .map((entry) => ({
            id: entry.siteId,
            code: entry.siteCode,
            name: entry.siteName,
          })),
        siteCount: own.filter(
          (level) => compareDecimal(level.onHand, "0") !== 0,
        ).length,
        negative: own.some((level) => compareDecimal(level.onHand, "0") < 0),
      };
    }),
    nextCursor,
  };
}

// --- the list as a file -------------------------------------------------------

export const STOCK_CSV_HEADERS = [
  "item",
  "revision",
  "name",
  "category",
  "site_code",
  "site",
  "on_hand",
  "available",
  "unit",
  "minimum",
] as const;

const EXPORT_PAGE = 500;

/**
 * The listed items' stock as CSV cells, one row per item and site, up to
 * `max` rows. A site counts when the item has or had stock there or is
 * planned there, and only when that site itself fits the view: "below"
 * gives the sites to refill, not every site of an item that is short in one.
 * "all" also names the items that have neither, without a site.
 */
export async function exportStock(
  input: StockFilters,
  max: number,
): Promise<CellValue[][]> {
  const view = input.view ?? "all";
  const sites = new Map(
    (
      await db
        .select({
          id: siteTable.id,
          code: siteTable.code,
          name: siteTable.name,
        })
        .from(siteTable)
        .where(eq(siteTable.workspaceId, input.workspaceId))
        .orderBy(asc(siteTable.name), asc(siteTable.id))
    ).map((site) => [site.id, site]),
  );
  const rows: CellValue[][] = [];
  let cursor: string | undefined;
  do {
    const { page, nextCursor } = await stockItemPage({
      ...input,
      cursor,
      limit: EXPORT_PAGE,
    });
    cursor = nextCursor ?? undefined;
    const itemIds = page.map((row) => row.id);
    if (itemIds.length === 0) break;
    const key = (itemId: string, siteId: string) => `${itemId} ${siteId}`;
    const [levels, planned] = await Promise.all([
      stockLevels(db, { ...input, itemIds }),
      db
        .select({
          itemId: inventoryItemSettingsTable.itemId,
          siteId: inventoryItemSettingsTable.siteId,
          minQuantity: inventoryItemSettingsTable.minQuantity,
          belowMinimumSince: inventoryItemSettingsTable.belowMinimumSince,
        })
        .from(inventoryItemSettingsTable)
        .where(inArray(inventoryItemSettingsTable.itemId, itemIds)),
    ]);
    const levelOf = new Map(
      levels.map((level) => [key(level.itemId, level.siteId), level]),
    );
    const planOf = new Map(
      planned.map((plan) => [key(plan.itemId, plan.siteId), plan]),
    );
    for (const item of page) {
      const before = rows.length;
      for (const site of sites.values()) {
        if (input.siteId && site.id !== input.siteId) continue;
        const level = levelOf.get(key(item.id, site.id));
        const plan = planOf.get(key(item.id, site.id));
        const minimum = plan?.minQuantity ?? null;
        const onHand = level?.onHand ?? "0";
        const fits =
          view === "in_stock"
            ? compareDecimal(onHand, "0") !== 0
            : view === "negative"
              ? compareDecimal(onHand, "0") < 0
              : view === "below"
                ? Boolean(plan?.belowMinimumSince)
                : Boolean(level || minimum !== null || input.siteId);
        if (!fits) continue;
        rows.push([
          item.number,
          item.revision,
          item.name,
          item.categoryName ?? "",
          site.code,
          site.name,
          numberCell(onHand),
          numberCell(level?.available ?? "0"),
          item.unitCode,
          minimum === null ? "" : numberCell(minimum),
        ]);
      }
      if (view === "all" && !input.siteId && rows.length === before) {
        rows.push([
          item.number,
          item.revision,
          item.name,
          item.categoryName ?? "",
          "",
          "",
          0,
          0,
          item.unitCode,
          "",
        ]);
      }
    }
  } while (cursor && rows.length < max);
  return rows.slice(0, max);
}

// --- one item ---------------------------------------------------------------

const settingsColumns = {
  siteId: inventoryItemSettingsTable.siteId,
  minQuantity: inventoryItemSettingsTable.minQuantity,
  maxQuantity: inventoryItemSettingsTable.maxQuantity,
  reorderQuantity: inventoryItemSettingsTable.reorderQuantity,
  leadTimeDays: inventoryItemSettingsTable.leadTimeDays,
  defaultBinId: registerItemTable.id,
  defaultBinCode: registerItemTable.code,
  projectId: projectTable.id,
  projectName: projectTable.name,
  projectDeletedAt: projectTable.deletedAt,
  reorderTaskId: inventoryItemSettingsTable.reorderTaskId,
  belowMinimumSince: inventoryItemSettingsTable.belowMinimumSince,
  inspectOnReceipt: inventoryItemSettingsTable.inspectOnReceipt,
  checklistId: inspectionChecklistTable.id,
  checklistName: inspectionChecklistTable.name,
  checklistProjectId: inspectionChecklistTable.projectId,
};

const amountOrNull = (value: string | null) =>
  value === null ? null : addDecimal(value, "0");

async function settingsOf(itemId: string, hiddenProjectIds: readonly string[]) {
  const rows = await db
    .select(settingsColumns)
    .from(inventoryItemSettingsTable)
    .leftJoin(
      registerItemTable,
      eq(registerItemTable.id, inventoryItemSettingsTable.defaultBinId),
    )
    .leftJoin(
      projectTable,
      eq(projectTable.id, inventoryItemSettingsTable.reorderProjectId),
    )
    .leftJoin(
      inspectionChecklistTable,
      eq(
        inspectionChecklistTable.id,
        inventoryItemSettingsTable.inspectionChecklistId,
      ),
    )
    .where(eq(inventoryItemSettingsTable.itemId, itemId));
  const tasks = await taskLabels(
    rows.flatMap((row) => row.reorderTaskId ?? []),
  );
  const unread = await withUnreadTasks(hiddenProjectIds);
  return new Map(
    rows.map((row) => {
      const task = row.reorderTaskId ? tasks.get(row.reorderTaskId) : undefined;
      const hidden = row.projectId
        ? hiddenProjectIds.includes(row.projectId)
        : false;
      const hiddenChecklist = row.checklistProjectId
        ? hiddenProjectIds.includes(row.checklistProjectId)
        : false;
      return [
        row.siteId,
        {
          minQuantity: amountOrNull(row.minQuantity),
          maxQuantity: amountOrNull(row.maxQuantity),
          reorderQuantity: amountOrNull(row.reorderQuantity),
          leadTimeDays: row.leadTimeDays,
          defaultBin: row.defaultBinId
            ? { id: row.defaultBinId, code: row.defaultBinCode ?? "" }
            : null,
          reorderProject:
            row.projectId && !row.projectDeletedAt && !hidden
              ? { id: row.projectId, name: row.projectName ?? "" }
              : null,
          hiddenReorderProject: hidden,
          reorderTask: task && !unread.includes(task.projectId) ? task : null,
          belowMinimumSince: row.belowMinimumSince,
          inspectOnReceipt: row.inspectOnReceipt,
          inspectionChecklist:
            row.checklistId && !hiddenChecklist
              ? { id: row.checklistId, name: row.checklistName ?? "" }
              : null,
          hiddenInspectionChecklist: hiddenChecklist,
        },
      ];
    }),
  );
}

/** One item's stock by site and location, with its planning numbers. */
export async function itemStock(input: {
  workspaceId: string;
  itemId: string;
  hiddenProjectIds: readonly string[];
}) {
  const { workspaceId, itemId } = input;
  const [item] = await db
    .select({
      id: itemTable.id,
      number: itemTable.number,
      revision: itemTable.revision,
      name: itemTable.name,
      tracking: itemTable.tracking,
      unitCode: unitTable.code,
      unitDecimals: unitTable.decimals,
    })
    .from(itemTable)
    .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
    .where(
      and(eq(itemTable.id, itemId), eq(itemTable.workspaceId, workspaceId)),
    )
    .limit(1);
  if (!item) throw new HTTPException(404, { message: STOCK_ITEM_NOT_FOUND });
  const today = await workspaceToday(workspaceId);
  const [totals, bins, settings] = await Promise.all([
    db
      .select({
        siteId: inventoryBalanceTable.siteId,
        onHand: onHandSum,
        available: availableSumOn(today),
        expired: expiredSumOn(today),
      })
      .from(inventoryBalanceTable)
      .leftJoin(
        inventoryLocationTable,
        eq(inventoryLocationTable.registerItemId, inventoryBalanceTable.binId),
      )
      .leftJoin(lotTable, eq(lotTable.id, inventoryBalanceTable.lotId))
      .where(eq(inventoryBalanceTable.itemId, itemId))
      .groupBy(inventoryBalanceTable.siteId),
    db
      .select({
        siteId: inventoryBalanceTable.siteId,
        onHand: onHandSum,
        available: availableSumOn(today),
        expired: expiredSumOn(today),
        binId: registerItemTable.id,
        code: registerItemTable.code,
        name: registerItemTable.name,
        path: binPathSql,
        nettable: inventoryLocationTable.nettable,
        active: inventoryLocationTable.active,
      })
      .from(inventoryBalanceTable)
      .leftJoin(
        registerItemTable,
        eq(registerItemTable.id, inventoryBalanceTable.binId),
      )
      .leftJoin(
        inventoryLocationTable,
        eq(inventoryLocationTable.registerItemId, inventoryBalanceTable.binId),
      )
      .leftJoin(lotTable, eq(lotTable.id, inventoryBalanceTable.lotId))
      .where(
        and(
          eq(inventoryBalanceTable.itemId, itemId),
          ne(inventoryBalanceTable.onHand, "0"),
        ),
      )
      .groupBy(
        inventoryBalanceTable.siteId,
        registerItemTable.id,
        inventoryLocationTable.registerItemId,
      )
      .orderBy(asc(sql`lower(${registerItemTable.code})`))
      .limit(MAX_BINS_PER_ITEM + 1),
    settingsOf(itemId, input.hiddenProjectIds),
  ]);
  const siteIds = [
    ...new Set([...totals.map((row) => row.siteId), ...settings.keys()]),
  ];
  const sites =
    siteIds.length === 0
      ? []
      : await db
          .select({
            id: siteTable.id,
            code: siteTable.code,
            name: siteTable.name,
            archivedAt: siteTable.archivedAt,
          })
          .from(siteTable)
          .where(inArray(siteTable.id, siteIds))
          .orderBy(asc(siteTable.name), asc(siteTable.id));
  const shownBins = bins.slice(0, MAX_BINS_PER_ITEM);
  const stockOf = (siteId: string) => {
    const row = totals.find((entry) => entry.siteId === siteId);
    return {
      onHand: addDecimal(row?.onHand ?? "0", "0"),
      available: addDecimal(row?.available ?? "0", "0"),
      expired: addDecimal(row?.expired ?? "0", "0"),
    };
  };
  return {
    item: {
      id: item.id,
      number: item.number,
      revision: item.revision,
      name: item.name,
      unitCode: item.unitCode,
      unitDecimals: item.unitDecimals,
      tracking: item.tracking,
      stocked: item.tracking !== "none",
    },
    onHand: totals.reduce((sum, row) => addDecimal(sum, row.onHand), "0"),
    available: totals.reduce((sum, row) => addDecimal(sum, row.available), "0"),
    expired: totals.reduce((sum, row) => addDecimal(sum, row.expired), "0"),
    sites: sites
      // An archived site matters only while something is left there.
      .filter(
        (site) =>
          !site.archivedAt ||
          compareDecimal(stockOf(site.id).onHand, "0") !== 0,
      )
      .map((site) => ({
        site: {
          id: site.id,
          code: site.code,
          name: site.name,
          archived: site.archivedAt !== null,
        },
        ...stockOf(site.id),
        bins: shownBins
          .filter((row) => row.siteId === site.id)
          .map((row) => ({
            bin: row.binId
              ? {
                  id: row.binId,
                  code: row.code ?? "",
                  name: row.name ?? "",
                  path: row.path,
                  nettable: row.nettable ?? true,
                  active: row.active ?? true,
                }
              : null,
            onHand: addDecimal(row.onHand, "0"),
            available: addDecimal(row.available, "0"),
            expired: addDecimal(row.expired, "0"),
          })),
        settings: settings.get(site.id) ?? null,
      })),
    moreBins: bins.length > MAX_BINS_PER_ITEM,
  };
}

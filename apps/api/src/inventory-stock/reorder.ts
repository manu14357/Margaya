import { and, asc, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import db from "../database";
import {
  inventoryItemSettingsTable,
  itemTable,
  siteTable,
  unitTable,
  workspaceAppTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { stockLevels } from "../inventory/balances";
import { stockItemLabel } from "../inventory/catalog";
import { INVENTORY_APP_KEY, INVENTORY_CHANGED_EVENT } from "../inventory/types";
import type { PreparedTaskCreate } from "../task/controllers/create-task";
import { withSafePosting } from "../utils/posting";
import {
  insertRefillTask,
  prepareRefillTask,
  refillText,
  taskCreator,
  taskStates,
} from "./refill-tasks";
import { judgeMinimum, reorderAmount } from "./reorder-rules";

// Minimums: available stock under an item's minimum at a site marks it and,
// when a project is chosen, opens one task there. It runs after every stock
// change, when the numbers are saved, and nightly for what was missed (a task
// closed long ago, a server that stopped between a posting and its event).
//
// The settings row is locked while deciding, so a change on two instances at
// once, or the nightly run beside a posting, still opens one task.

function loadPlanned(input: {
  workspaceId: string;
  itemIds: readonly string[];
  siteIds?: readonly string[];
}) {
  return db
    .select({
      itemId: inventoryItemSettingsTable.itemId,
      siteId: inventoryItemSettingsTable.siteId,
      minQuantity: inventoryItemSettingsTable.minQuantity,
      maxQuantity: inventoryItemSettingsTable.maxQuantity,
      reorderQuantity: inventoryItemSettingsTable.reorderQuantity,
      leadTimeDays: inventoryItemSettingsTable.leadTimeDays,
      reorderProjectId: inventoryItemSettingsTable.reorderProjectId,
      reorderTaskId: inventoryItemSettingsTable.reorderTaskId,
      belowMinimumSince: inventoryItemSettingsTable.belowMinimumSince,
      updatedBy: inventoryItemSettingsTable.updatedBy,
      itemNumber: itemTable.number,
      itemRevision: itemTable.revision,
      itemName: itemTable.name,
      // A replaced or inactive item is not ordered again.
      planned: sql<boolean>`(${itemTable.active} and ${itemTable.isCurrentRevision} and ${itemTable.tracking} <> 'none' and ${siteTable.archivedAt} is null)`,
      unitCode: unitTable.code,
      siteName: siteTable.name,
    })
    .from(inventoryItemSettingsTable)
    .innerJoin(itemTable, eq(itemTable.id, inventoryItemSettingsTable.itemId))
    .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
    .innerJoin(siteTable, eq(siteTable.id, inventoryItemSettingsTable.siteId))
    .where(
      and(
        eq(inventoryItemSettingsTable.workspaceId, input.workspaceId),
        inArray(inventoryItemSettingsTable.itemId, [...input.itemIds]),
        input.siteIds
          ? inArray(inventoryItemSettingsTable.siteId, [...input.siteIds])
          : undefined,
        or(
          isNotNull(inventoryItemSettingsTable.minQuantity),
          isNotNull(inventoryItemSettingsTable.belowMinimumSince),
        ),
      ),
    );
}
type PlannedRow = Awaited<ReturnType<typeof loadPlanned>>[number];

/** The task's words and creator, filled in before the settings are locked. */
async function prepareTask(
  workspaceId: string,
  row: PlannedRow,
  available: string,
): Promise<PreparedTaskCreate | null> {
  if (!row.reorderProjectId || row.minQuantity === null) return null;
  const creator = await taskCreator(workspaceId, row.reorderProjectId, [
    row.updatedBy,
  ]);
  if (!creator) {
    console.warn(
      `Reorder task for item ${row.itemId} not created: project ${row.reorderProjectId} is in the trash, or nobody left in the workspace can see it`,
    );
    return null;
  }
  const t = refillText(creator.locale);
  const item = stockItemLabel({
    number: row.itemNumber,
    revision: row.itemRevision,
  });
  const quantity = reorderAmount({
    ...row,
    available,
    minQuantity: row.minQuantity,
  });
  return prepareRefillTask({
    projectId: row.reorderProjectId,
    creatorId: creator.id,
    title: t("inventory:stock.reorderTask.title", {
      item,
      name: row.itemName,
      quantity,
      unit: row.unitCode,
    }),
    description: t("inventory:stock.reorderTask.description", {
      item,
      name: row.itemName,
      site: row.siteName,
      available,
      minimum: reorderNumber(row.minQuantity),
      quantity,
      unit: row.unitCode,
    }),
  });
}

/** "5.000000" from the database as "5". */
const reorderNumber = (value: string) =>
  value.includes(".") ? value.replace(/\.?0+$/, "") : value;

/** Decides about one item and site under its lock. Returns true on a change. */
async function settle(
  workspaceId: string,
  row: PlannedRow,
  available: string,
  wantsTask: boolean,
): Promise<boolean> {
  const prepared = wantsTask
    ? await prepareTask(workspaceId, row, available)
    : null;
  const { result } = await withSafePosting(
    {
      workspaceId,
      userId: null,
      scope: "inventory.minimum",
      recordType: "item",
      recordId: row.itemId,
      lock: async (tx) => {
        const [locked] = await tx
          .select()
          .from(inventoryItemSettingsTable)
          .where(
            and(
              eq(inventoryItemSettingsTable.itemId, row.itemId),
              eq(inventoryItemSettingsTable.siteId, row.siteId),
            ),
          )
          .for("update");
        return locked;
      },
    },
    async (settings, context) => {
      const { tx } = context;
      const [level] = await stockLevels(tx, {
        workspaceId,
        itemIds: [row.itemId],
        siteId: row.siteId,
      });
      const now = new Date();
      const availableNow = level?.available ?? "0";
      const task = settings.reorderTaskId
        ? ((await taskStates(tx, [settings.reorderTaskId])).get(
            settings.reorderTaskId,
          ) ?? null)
        : null;
      const decision = judgeMinimum({
        available: availableNow,
        minQuantity: row.planned ? settings.minQuantity : null,
        belowMinimumSince: settings.belowMinimumSince,
        hasProject: settings.reorderProjectId !== null,
        task,
        leadTimeDays: settings.leadTimeDays,
        now,
      });
      const key = and(
        eq(inventoryItemSettingsTable.itemId, row.itemId),
        eq(inventoryItemSettingsTable.siteId, row.siteId),
      );
      if (decision.state === "fine") return { changed: false };
      if (decision.state === "recovered") {
        await tx
          .update(inventoryItemSettingsTable)
          .set({ belowMinimumSince: null })
          .where(key);
        return { changed: true };
      }
      // The project changed meanwhile: the next check creates the task.
      const create =
        decision.createTask &&
        prepared !== null &&
        prepared.projectId === settings.reorderProjectId &&
        settings.minQuantity !== null;
      if (!decision.isNew && !create) return { changed: false };
      let taskId: string | null = null;
      if (create && prepared && settings.minQuantity !== null) {
        const created = await insertRefillTask(context, prepared, {
          workspaceId,
          itemId: row.itemId,
          quantity: reorderAmount({
            ...settings,
            minQuantity: settings.minQuantity,
            available: availableNow,
          }),
        });
        taskId = created.id;
      }
      await tx
        .update(inventoryItemSettingsTable)
        .set({
          belowMinimumSince: settings.belowMinimumSince ?? now,
          ...(taskId ? { reorderTaskId: taskId } : {}),
        })
        .where(key);
      // Workspace rules hear it once per drop below the minimum; ids only,
      // never a quantity.
      if (settings.belowMinimumSince === null) {
        context.afterCommit(() =>
          publishEvent("inventory.below_minimum", {
            workspaceId,
            itemId: row.itemId,
            siteId: row.siteId,
            taskId,
          }),
        );
      }
      return { changed: true };
    },
  );
  return result.changed;
}

const BATCH = 200;

/**
 * Judges the minimums of these items. One item failing (a full project, a
 * deleted column) is logged and never stops the others.
 */
export async function checkMinimums(input: {
  workspaceId: string;
  itemIds: readonly string[];
  siteIds?: readonly string[];
}): Promise<number> {
  const { workspaceId } = input;
  const itemIds = [...new Set(input.itemIds)];
  let changed = 0;
  for (let start = 0; start < itemIds.length; start += BATCH) {
    const rows = await loadPlanned({
      workspaceId,
      itemIds: itemIds.slice(start, start + BATCH),
      siteIds: input.siteIds,
    });
    if (rows.length === 0) continue;
    const levels = new Map(
      (
        await stockLevels(db, {
          workspaceId,
          itemIds: [...new Set(rows.map((row) => row.itemId))],
        })
      ).map((level) => [`${level.itemId}|${level.siteId}`, level.available]),
    );
    const tasks = await taskStates(
      db,
      rows.flatMap((row) => row.reorderTaskId ?? []),
    );
    for (const row of rows) {
      const available = levels.get(`${row.itemId}|${row.siteId}`) ?? "0";
      // Decided without a lock first: almost every row has nothing to do.
      const decision = judgeMinimum({
        available,
        minQuantity: row.planned ? row.minQuantity : null,
        belowMinimumSince: row.belowMinimumSince,
        hasProject: row.reorderProjectId !== null,
        task: row.reorderTaskId ? (tasks.get(row.reorderTaskId) ?? null) : null,
        leadTimeDays: row.leadTimeDays,
        now: new Date(),
      });
      if (decision.state === "fine") continue;
      if (
        decision.state === "short" &&
        !decision.isNew &&
        !decision.createTask
      ) {
        continue;
      }
      try {
        const done = await settle(
          workspaceId,
          row,
          available,
          decision.state === "short" && decision.createTask,
        );
        if (done) changed += 1;
      } catch (error) {
        console.error(
          `Minimum check failed for item ${row.itemId} at site ${row.siteId}:`,
          error,
        );
      }
    }
  }
  if (changed > 0) {
    await publishEvent(INVENTORY_CHANGED_EVENT, { workspaceId });
  }
  return changed;
}

/** Every planned item of every workspace with the app on, page by page. */
export async function checkAllMinimums(): Promise<number> {
  let changed = 0;
  let after: { itemId: string; siteId: string } | null = null;
  for (;;) {
    const rows: { workspaceId: string; itemId: string; siteId: string }[] =
      await db
        .select({
          workspaceId: inventoryItemSettingsTable.workspaceId,
          itemId: inventoryItemSettingsTable.itemId,
          siteId: inventoryItemSettingsTable.siteId,
        })
        .from(inventoryItemSettingsTable)
        .innerJoin(
          workspaceAppTable,
          and(
            eq(
              workspaceAppTable.workspaceId,
              inventoryItemSettingsTable.workspaceId,
            ),
            eq(workspaceAppTable.appKey, INVENTORY_APP_KEY),
            eq(workspaceAppTable.enabled, true),
          ),
        )
        .where(
          and(
            or(
              isNotNull(inventoryItemSettingsTable.minQuantity),
              isNotNull(inventoryItemSettingsTable.belowMinimumSince),
            ),
            after
              ? sql`(${inventoryItemSettingsTable.itemId}, ${inventoryItemSettingsTable.siteId}) > (${after.itemId}, ${after.siteId})`
              : undefined,
          ),
        )
        .orderBy(
          asc(inventoryItemSettingsTable.itemId),
          asc(inventoryItemSettingsTable.siteId),
        )
        .limit(1_000);
    const last = rows.at(-1);
    if (!last) return changed;
    after = last;
    const byWorkspace = new Map<string, string[]>();
    for (const row of rows) {
      const items = byWorkspace.get(row.workspaceId) ?? [];
      items.push(row.itemId);
      byWorkspace.set(row.workspaceId, items);
    }
    for (const [workspaceId, itemIds] of byWorkspace) {
      changed += await checkMinimums({ workspaceId, itemIds });
    }
  }
}

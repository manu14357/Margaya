import { and, eq, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import {
  changeRequestTable,
  itemMethodLineTable,
  itemMethodTable,
  itemTable,
} from "../database/schema";
import type { PostingProblem } from "../utils/posting/preflight";
import { resolveLineType } from "./line-type";
import { FROZEN_CHANGE_STAGES } from "./lock";
import { ITEM_RECORD_TYPE, type Transaction } from "./types";

// What a change of an item's unit or supply does to the BOM lines that use
// it. Callers hold the workspace's BOM structure lock (lockBomStructure)
// and take it BEFORE they lock the item rows, the order every method write
// uses.

export type LiveUse = {
  lineId: string;
  methodId: string;
  methodStatus: string;
  parentItemId: string;
  unitId: string;
  conversionFactor: string | null;
  lineType: string;
  componentMethodId: string | null;
  changeId: string | null;
  changeStage: string | null;
};

/** BOM lines on active or draft methods that use the item. */
export async function liveUsesOf(
  tx: Transaction,
  itemId: string,
): Promise<LiveUse[]> {
  return tx
    .select({
      lineId: itemMethodLineTable.id,
      methodId: itemMethodLineTable.methodId,
      methodStatus: itemMethodTable.status,
      parentItemId: itemMethodLineTable.parentItemId,
      unitId: itemMethodLineTable.unitId,
      conversionFactor: itemMethodLineTable.conversionFactor,
      lineType: itemMethodLineTable.lineType,
      componentMethodId: itemMethodLineTable.componentMethodId,
      changeId: itemMethodTable.changeId,
      changeStage: changeRequestTable.stage,
    })
    .from(itemMethodLineTable)
    .innerJoin(
      itemMethodTable,
      eq(itemMethodTable.id, itemMethodLineTable.methodId),
    )
    .leftJoin(
      changeRequestTable,
      eq(changeRequestTable.id, itemMethodTable.changeId),
    )
    .where(
      and(
        eq(itemMethodLineTable.componentItemId, itemId),
        ne(itemMethodTable.status, "archived"),
      ),
    );
}

const isFrozen = (use: Pick<LiveUse, "changeStage">) =>
  (FROZEN_CHANGE_STAGES as readonly string[]).includes(use.changeStage ?? "");

type ItemRef = { id: string; number: string; revision: string };

const valuesOf = (
  item: ItemRef,
  uses: readonly { parentItemId: string }[],
) => ({
  number: item.number,
  revision: item.revision,
  lines: uses.length,
  parents: new Set(uses.map((use) => use.parentItemId)).size,
});

/**
 * Problems of giving a used item another unit. BOM quantities without their
 * own factor count in the item's unit, so the change reads them in the new
 * one: that needs an acknowledgement. Lines with a factor to the old unit,
 * and drafts frozen in a review, block it. Pure, for the unit tests.
 */
export function unitChangeProblems(
  item: ItemRef,
  uses: readonly Pick<
    LiveUse,
    "unitId" | "conversionFactor" | "parentItemId" | "changeStage"
  >[],
  newUnitId: string,
): PostingProblem[] {
  if (uses.length === 0) return [];
  const target = { type: ITEM_RECORD_TYPE, id: item.id };
  const label = item.revision
    ? `${item.number} rev ${item.revision}`
    : item.number;
  const stuck = uses.filter(
    (use) =>
      isFrozen(use) ||
      (use.conversionFactor !== null && use.unitId !== newUnitId),
  );
  if (stuck.length > 0) {
    return [
      {
        code: "item_unit_converted",
        severity: "block",
        message: `${stuck.length} BOM lines convert to the current unit of ${label}, or are in review. Change or remove those lines first.`,
        values: valuesOf(item, stuck),
        target,
      },
    ];
  }
  return [
    {
      code: "item_unit_in_use",
      severity: "warn",
      message: `${label} is in ${uses.length} BOM lines. Their quantities stay as typed and will count in the new unit.`,
      values: valuesOf(item, uses),
      target,
    },
  ];
}

/** A warning when the item stops being usable while live BOMs still use it. */
export async function stillUsedProblems(
  tx: Transaction,
  item: ItemRef,
): Promise<PostingProblem[]> {
  const uses = await liveUsesOf(tx, item.id);
  if (uses.length === 0) return [];
  const label = item.revision
    ? `${item.number} rev ${item.revision}`
    : item.number;
  return [
    {
      code: "item_still_used",
      severity: "warn",
      message: `${label} is still in ${uses.length} BOM lines. They keep it until you change them.`,
      values: valuesOf(item, uses),
      target: { type: ITEM_RECORD_TYPE, id: item.id },
    },
  ];
}

/** Puts the lines of a used item in its new unit (after the checks above). */
export async function moveLinesToUnit(
  tx: Transaction,
  itemId: string,
  unitId: string,
): Promise<string[]> {
  const uses = await liveUsesOf(tx, itemId);
  if (uses.length === 0) return [];
  await tx
    .update(itemMethodLineTable)
    .set({ unitId, conversionFactor: null, updatedAt: sql`now()` })
    .where(
      inArray(
        itemMethodLineTable.id,
        uses.map((use) => use.lineId),
      ),
    );
  return [...new Set(uses.map((use) => use.methodId))];
}

/**
 * Gives the draft lines of an item the line type its new supply allows, and
 * the method that goes with it. Active versions keep what was released;
 * drafts frozen in a review stay as reviewed. Returns the touched methods.
 */
export async function applySupplyToDrafts(
  tx: Transaction,
  itemId: string,
  supply: string,
): Promise<string[]> {
  const uses = (await liveUsesOf(tx, itemId)).filter(
    (use) => use.methodStatus === "draft" && !isFrozen(use),
  );
  const changed = uses.filter(
    (use) => resolveLineType(supply, use.lineType) !== use.lineType,
  );
  if (changed.length === 0) return [];
  const active =
    supply === "make" ? await activeMethodIds(tx, [itemId]) : new Map();
  await tx
    .update(itemMethodLineTable)
    .set({
      lineType: resolveLineType(supply, null),
      componentMethodId: active.get(itemId) ?? null,
      updatedAt: sql`now()`,
    })
    .where(
      inArray(
        itemMethodLineTable.id,
        changed.map((use) => use.lineId),
      ),
    );
  return [...new Set(changed.map((use) => use.methodId))];
}

/** The active version of each item that has one. */
export async function activeMethodIds(
  tx: Transaction,
  itemIds: readonly string[],
): Promise<Map<string, string>> {
  if (itemIds.length === 0) return new Map();
  const rows = await tx
    .select({ id: itemMethodTable.id, itemId: itemMethodTable.itemId })
    .from(itemMethodTable)
    .where(
      and(
        inArray(itemMethodTable.itemId, [...new Set(itemIds)]),
        eq(itemMethodTable.status, "active"),
      ),
    );
  return new Map(rows.map((row) => [row.itemId, row.id]));
}

/**
 * Brings the lines of a copied or restored method up to date: a line pinned
 * to an archived version of its component, or to a draft of another change
 * request, moves to the component's active version, and a line without a
 * factor takes the component's present unit (its quantity counts in it).
 */
export async function refreshLines(
  tx: Transaction,
  method: { id: string; changeId: string | null },
) {
  const pins = await tx
    .select({
      id: itemMethodLineTable.id,
      componentItemId: itemMethodLineTable.componentItemId,
      status: itemMethodTable.status,
      changeId: itemMethodTable.changeId,
    })
    .from(itemMethodLineTable)
    .innerJoin(
      itemMethodTable,
      eq(itemMethodTable.id, itemMethodLineTable.componentMethodId),
    )
    .where(eq(itemMethodLineTable.methodId, method.id));
  const stale = pins.filter(
    (pin) =>
      pin.status === "archived" ||
      (pin.changeId !== null && pin.changeId !== method.changeId),
  );
  const active = await activeMethodIds(
    tx,
    stale.map((line) => line.componentItemId),
  );
  for (const componentItemId of new Set(
    stale.map((line) => line.componentItemId),
  )) {
    await tx
      .update(itemMethodLineTable)
      .set({
        componentMethodId: active.get(componentItemId) ?? null,
        updatedAt: sql`now()`,
      })
      .where(
        inArray(
          itemMethodLineTable.id,
          stale
            .filter((line) => line.componentItemId === componentItemId)
            .map((line) => line.id),
        ),
      );
  }
  const units = await tx
    .select({ id: itemMethodLineTable.id, unitId: itemTable.unitId })
    .from(itemMethodLineTable)
    .innerJoin(itemTable, eq(itemTable.id, itemMethodLineTable.componentItemId))
    .where(
      and(
        eq(itemMethodLineTable.methodId, method.id),
        isNull(itemMethodLineTable.conversionFactor),
        ne(itemMethodLineTable.unitId, itemTable.unitId),
      ),
    );
  for (const line of units) {
    await tx
      .update(itemMethodLineTable)
      .set({ unitId: line.unitId, updatedAt: sql`now()` })
      .where(eq(itemMethodLineTable.id, line.id));
  }
}

/** The components of a method that belong to an unreleased change request. */
export async function unreleasedComponents(tx: Transaction, methodId: string) {
  return tx
    .selectDistinct({
      id: itemTable.id,
      number: itemTable.number,
      changeId: itemTable.createdByChangeId,
    })
    .from(itemMethodLineTable)
    .innerJoin(itemTable, eq(itemTable.id, itemMethodLineTable.componentItemId))
    .where(
      and(
        eq(itemMethodLineTable.methodId, methodId),
        eq(itemTable.revisionStatus, "draft"),
        isNotNull(itemTable.createdByChangeId),
      ),
    );
}

import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  itemMethodLineTable,
  itemMethodTable,
  itemTable,
} from "../database/schema";
import { activeMethodIds } from "../item-method/component-change";
import { assertNoCycle } from "../item-method/cycle";
import { resolveLineType } from "../item-method/line-type";
import { lockBomStructure, type ReleaseControl } from "../item-method/lock";
import type { Executor, Transaction } from "../item-method/types";
import {
  acknowledgementChanges,
  assertPreflight,
  type PostingProblem,
} from "../utils/posting";
import {
  announceMethods,
  familyCondition,
  ITEM_NOT_FOUND,
  type ItemRow,
} from "./items";
import { writeItemHistory } from "./platform";
import { getItemSettings } from "./settings";
import { ITEM_RECORD_TYPE } from "./types";

// "Use this revision in BOMs": a released revision becomes the current one
// of its number, but bills of materials keep the revision they were written
// with until a person moves them here, in one step. Left alone and counted:
// - drafts a change request owns (they change inside that change);
// - released parents while release control is enforced (those need a change
//   request);
// - lines whose old revision counts in another unit (the quantity would
//   change its meaning).

export type OutdatedUse = {
  lineId: string;
  methodId: string;
  parentItemId: string;
  parentStatus: string;
  changeId: string | null;
  lineType: string;
  componentUnitId: string;
  componentRevision: string;
};

/** Whether a line moves to the new revision: pure, for the unit tests. */
export function movesToRevision(
  use: Pick<OutdatedUse, "changeId" | "parentStatus" | "componentUnitId">,
  context: { unitId: string; releaseControl: ReleaseControl },
): boolean {
  if (use.changeId !== null) return false;
  if (context.releaseControl === "enforce" && use.parentStatus !== "draft") {
    return false;
  }
  return use.componentUnitId === context.unitId;
}

const component = alias(itemTable, "outdated_component");
const parent = alias(itemTable, "outdated_parent");

/**
 * Live BOM lines that use another revision of the item's number. Counted on
 * the current, released revision; with `forRelease`, on a revision not yet
 * released, as if it were (what the release dialog's box would move).
 */
export async function outdatedUses(
  reader: Executor,
  item: ItemRow,
  releaseControl: ReleaseControl,
  options: { forRelease?: boolean } = {},
): Promise<{ movable: OutdatedUse[]; skipped: number }> {
  const counts = options.forRelease
    ? item.revisionStatus !== "released"
    : item.isCurrentRevision && item.revisionStatus === "released";
  if (!counts) return { movable: [], skipped: 0 };
  const uses = await reader
    .select({
      lineId: itemMethodLineTable.id,
      methodId: itemMethodLineTable.methodId,
      parentItemId: itemMethodLineTable.parentItemId,
      parentStatus: parent.revisionStatus,
      changeId: itemMethodTable.changeId,
      lineType: itemMethodLineTable.lineType,
      componentUnitId: component.unitId,
      componentRevision: component.revision,
    })
    .from(itemMethodLineTable)
    .innerJoin(
      itemMethodTable,
      eq(itemMethodTable.id, itemMethodLineTable.methodId),
    )
    .innerJoin(component, eq(component.id, itemMethodLineTable.componentItemId))
    .innerJoin(parent, eq(parent.id, itemMethodLineTable.parentItemId))
    .where(
      and(
        inArray(
          itemMethodLineTable.componentItemId,
          reader
            .select({ id: itemTable.id })
            .from(itemTable)
            .where(and(familyCondition(item), ne(itemTable.id, item.id))),
        ),
        ne(itemMethodLineTable.parentItemId, item.id),
        ne(itemMethodTable.status, "archived"),
      ),
    );
  const movable = uses.filter((use) =>
    movesToRevision(use, { unitId: item.unitId, releaseControl }),
  );
  return { movable, skipped: uses.length - movable.length };
}

export type MovedUses = {
  updatedLines: number;
  updatedItems: number;
  skipped: number;
  methodIds: string[];
};

/**
 * Moves the outdated BOM lines to the item, inside `tx`, which holds the
 * BOM structure lock. Also the second half of "release and use this
 * revision": then the person ticked the box, which answers the warning.
 */
export async function moveUsesToRevision(
  tx: Transaction,
  input: {
    itemId: string;
    userId: string;
    acknowledgedWarnings?: string[];
    releaseControl: ReleaseControl;
  },
): Promise<MovedUses> {
  const { releaseControl } = input;
  const [item] = await tx
    .select()
    .from(itemTable)
    .where(eq(itemTable.id, input.itemId))
    .for("share");
  if (!item) throw new HTTPException(404, { message: ITEM_NOT_FOUND });
  if (!item.isCurrentRevision || item.revisionStatus !== "released") {
    throw new HTTPException(409, {
      message: "Only the current, released revision can replace older ones",
    });
  }
  const { movable, skipped } = await outdatedUses(tx, item, releaseControl);
  const parents = [...new Set(movable.map((use) => use.parentItemId))];
  if (movable.length === 0) {
    return { updatedLines: 0, updatedItems: 0, skipped, methodIds: [] };
  }
  const label = item.revision
    ? `${item.number} rev ${item.revision}`
    : item.number;
  const problem: PostingProblem = {
    code: "item_boms_will_change",
    severity: "warn",
    message: `${movable.length} BOM lines in ${parents.length} items move to ${label}.`,
    values: {
      number: item.number,
      revision: item.revision,
      lines: movable.length,
      parents: parents.length,
      skipped,
    },
    target: { type: ITEM_RECORD_TYPE, id: item.id },
  };
  const { acknowledged } = assertPreflight(
    [problem],
    input.acknowledgedWarnings,
  );
  for (const parentItemId of parents) {
    await assertNoCycle(tx, parentItemId, item.id);
  }
  const active = await activeMethodIds(tx, [item.id]);
  for (const requested of ["kit", "sub_assembly"] as const) {
    // Only a kit keeps its type; every other line follows the supply.
    const lines = movable.filter(
      (use) => (use.lineType === "kit") === (requested === "kit"),
    );
    if (lines.length === 0) continue;
    const lineType = resolveLineType(item.supply, requested);
    await tx
      .update(itemMethodLineTable)
      .set({
        componentItemId: item.id,
        lineType,
        componentMethodId:
          item.supply === "make" ? (active.get(item.id) ?? null) : null,
        updatedAt: sql`now()`,
      })
      .where(
        inArray(
          itemMethodLineTable.id,
          lines.map((use) => use.lineId),
        ),
      );
  }
  await writeItemHistory(tx, {
    workspaceId: item.workspaceId,
    itemId: item.id,
    action: "boms_updated",
    actorId: input.userId,
    changes: acknowledgementChanges(acknowledged),
  });
  for (const parentItemId of parents) {
    const from = movable.find((use) => use.parentItemId === parentItemId);
    await writeItemHistory(tx, {
      workspaceId: item.workspaceId,
      itemId: parentItemId,
      action: "bom_component_revised",
      actorId: input.userId,
      changes: {
        component: {
          from: `${item.number} ${from?.componentRevision ?? ""}`.trim(),
          to: `${item.number} ${item.revision}`.trim(),
        },
      },
    });
  }
  return {
    updatedLines: movable.length,
    updatedItems: parents.length,
    skipped,
    methodIds: movable.map((use) => use.methodId),
  };
}

export async function useRevisionInBoms(input: {
  item: ItemRow;
  userId: string;
  acknowledgedWarnings?: string[];
}) {
  const { releaseControl } = await getItemSettings(input.item.workspaceId);
  const result = await db.transaction(async (tx) => {
    await lockBomStructure(tx, input.item.workspaceId);
    return moveUsesToRevision(tx, {
      itemId: input.item.id,
      userId: input.userId,
      acknowledgedWarnings: input.acknowledgedWarnings,
      releaseControl,
    });
  });
  await announceMethods(input.item.workspaceId, result.methodIds, input.userId);
  return {
    updatedLines: result.updatedLines,
    updatedItems: result.updatedItems,
    skippedLines: result.skipped,
  };
}

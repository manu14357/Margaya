import { and, asc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  itemMethodLineTable,
  itemMethodTable,
  itemTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { followActiveMethod } from "../inspection-plan/method-operations";
import { recordEvent } from "../record-event";
import { refreshLines } from "./component-change";
import { findPath, liveBomEdges } from "./cycle";
import { bomLoop, jsonError, METHOD_ALREADY_ACTIVE_CODE } from "./errors";
import { lockBomStructure, lockItemMethods, type MethodRow } from "./lock";
import {
  ITEM_RECORD_TYPE,
  MAX_BOM_LEVELS,
  METHOD_NOT_FOUND,
  type Transaction,
} from "./types";

// The ONE activation function. Every path that makes a version active (the
// activate route, a copy that asks for "active", a change request's release)
// calls it, so parent BOM lines are always repointed (the reference skips
// that on one path). In the caller's transaction, under the item's version
// locks: refuse a repeat, walk the loop guard again, archive the active
// version, activate this one, repoint every live parent line.

export type ActivationResult = {
  workspaceId: string;
  itemId: string;
  method: MethodRow;
  previousStatus: "draft" | "archived";
  archivedMethodId: string | null;
  /** Parent methods whose lines now point at this version. */
  repointedMethods: { methodId: string; itemId: string }[];
  repointedLineCount: number;
};

/**
 * Which lines an activation repoints: every line on a live parent, also one
 * left on an archived version. Archived parents stay as history. Pure, for
 * the unit tests.
 */
export function linesToRepoint<
  L extends {
    id: string;
    componentMethodId: string | null;
    parentMethodStatus: string;
  },
>(lines: readonly L[], targetId: string) {
  return lines.filter(
    (line) =>
      line.parentMethodStatus !== "archived" &&
      line.componentMethodId !== targetId,
  );
}

export async function activateMethod(
  tx: Transaction,
  input: { methodId: string; actorId: string | null },
): Promise<ActivationResult> {
  const [peek] = await tx
    .select({
      workspaceId: itemMethodTable.workspaceId,
      itemId: itemMethodTable.itemId,
    })
    .from(itemMethodTable)
    .where(eq(itemMethodTable.id, input.methodId))
    .limit(1);
  if (!peek) throw new HTTPException(404, { message: METHOD_NOT_FOUND });

  await lockBomStructure(tx, peek.workspaceId);
  const versions = await lockItemMethods(tx, peek.itemId);
  const target = versions.find((row) => row.id === input.methodId);
  if (!target) throw new HTTPException(404, { message: METHOD_NOT_FOUND });
  if (target.status === "active") {
    throw jsonError(409, {
      code: METHOD_ALREADY_ACTIVE_CODE,
      message: `Version ${target.version} is already the active method.`,
    });
  }

  // The loop guard once more: lines written while the tree looked clear may
  // close a loop together with drafts written since.
  const components = await tx
    .selectDistinct({ id: itemMethodLineTable.componentItemId })
    .from(itemMethodLineTable)
    .where(eq(itemMethodLineTable.methodId, target.id));
  const walk = await findPath(
    components.map((row) => row.id),
    target.itemId,
    liveBomEdges(tx),
  );
  if (walk.kind === "loop") {
    const numbers = await tx
      .select({ id: itemTable.id, number: itemTable.number })
      .from(itemTable)
      .where(inArray(itemTable.id, [target.itemId, ...walk.path]));
    const byId = new Map(numbers.map((row) => [row.id, row.number]));
    throw bomLoop(
      [target.itemId, ...walk.path].map((id) => byId.get(id) ?? id),
    );
  }
  if (walk.kind === "too_deep") {
    throw new HTTPException(422, {
      message: `The bill of materials is deeper than ${MAX_BOM_LEVELS} levels.`,
    });
  }

  const now = new Date();
  const previous = versions.find((row) => row.status === "active") ?? null;
  if (previous) {
    await tx
      .update(itemMethodTable)
      .set({ status: "archived", archivedAt: now })
      .where(eq(itemMethodTable.id, previous.id));
  }
  const [method] = await tx
    .update(itemMethodTable)
    .set({
      status: "active",
      activatedAt: now,
      activatedBy: input.actorId,
      archivedAt: null,
    })
    .where(eq(itemMethodTable.id, target.id))
    .returning();
  if (!method) throw new HTTPException(404, { message: METHOD_NOT_FOUND });

  // Inspection plans, document links and FMEAs follow the version.
  await followActiveMethod(tx, {
    itemId: target.itemId,
    methodId: target.id,
    previousMethodId: previous?.id ?? null,
  });

  // A version brought back may still point at versions of its components
  // that were archived since.
  await refreshLines(tx, target);

  // Repoint parent lines: made lines of the item on live (active or draft)
  // methods anywhere. Lines on archived parents stay as history.
  const candidates = await tx
    .select({
      id: itemMethodLineTable.id,
      methodId: itemMethodLineTable.methodId,
      parentItemId: itemMethodLineTable.parentItemId,
      componentMethodId: itemMethodLineTable.componentMethodId,
      parentMethodStatus: itemMethodTable.status,
    })
    .from(itemMethodLineTable)
    .innerJoin(
      itemMethodTable,
      eq(itemMethodTable.id, itemMethodLineTable.methodId),
    )
    .where(
      and(
        eq(itemMethodLineTable.componentItemId, target.itemId),
        inArray(itemMethodLineTable.lineType, ["sub_assembly", "kit"]),
        ne(itemMethodTable.status, "archived"),
        or(
          isNull(itemMethodLineTable.componentMethodId),
          ne(itemMethodLineTable.componentMethodId, target.id),
        ),
      ),
    )
    .orderBy(asc(itemMethodLineTable.id))
    .for("no key update", { of: itemMethodLineTable });
  const repoint = linesToRepoint(candidates, target.id);
  if (repoint.length > 0) {
    await tx
      .update(itemMethodLineTable)
      .set({ componentMethodId: target.id, updatedAt: sql`now()` })
      .where(
        inArray(
          itemMethodLineTable.id,
          repoint.map((line) => line.id),
        ),
      );
  }

  await recordEvent(tx, {
    workspaceId: target.workspaceId,
    recordType: ITEM_RECORD_TYPE,
    recordId: target.itemId,
    action: "method_activated",
    actorId: input.actorId,
    changes: {
      version: { from: previous?.version ?? null, to: target.version },
      ...(target.status === "archived" ? { restored: true } : {}),
      repointedLines: repoint.length,
    },
  });

  return {
    workspaceId: target.workspaceId,
    itemId: target.itemId,
    method,
    previousStatus: target.status === "archived" ? "archived" : "draft",
    archivedMethodId: previous?.id ?? null,
    repointedMethods: [
      ...new Map(
        repoint.map((line) => [
          line.methodId,
          { methodId: line.methodId, itemId: line.parentItemId },
        ]),
      ).values(),
    ],
    repointedLineCount: repoint.length,
  };
}

/**
 * Publishes what an activation changed. Call it after the transaction
 * commits. Ids only: never quantities, costs or names.
 */
export async function announceActivation(
  result: ActivationResult,
  actorId: string | null,
) {
  await publishEvent("item_method.activated", {
    workspaceId: result.workspaceId,
    itemId: result.itemId,
    methodId: result.method.id,
    version: result.method.version,
    archivedMethodId: result.archivedMethodId,
    userId: actorId,
  });
  for (const parent of result.repointedMethods) {
    await publishEvent("item_method.updated", {
      workspaceId: result.workspaceId,
      itemId: parent.itemId,
      methodId: parent.methodId,
      userId: actorId,
    });
  }
}

import { and, asc, desc, eq, ne, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  changeRequestItemTable,
  changeRequestTable,
  itemMethodTable,
  itemTable,
} from "../database/schema";
import { releaseOperations } from "../inspection-plan/method-operations";
import { createItemInTx, type ItemRow, publishItemEvent } from "../item/items";
import { removeItemPlatformData, writeItemHistory } from "../item/platform";
import { createRevision } from "../item/revisions";
import { copyMethod, nextVersion } from "../item-method/copy";
import { lockBomStructure, lockItemMethods } from "../item-method/lock";
import { publishMethodUpdated } from "../item-method/write";
import type { z } from "../openapi";
import type { ChangeItemRow } from "./access";
import {
  assertDraftStage,
  eventBase,
  type LockedChangeRequest,
  lockChangeRequest,
  pgCode,
  publishChangeEvent,
} from "./core";
import { type Transaction, writeHistory } from "./platform";
import type { addChangeItemBody, updateChangeItemBody } from "./schema";
import { MAX_ITEMS_PER_CHANGE } from "./types";

// Affected items: what a change request changes, each with a real draft.
// - version: a draft method of the item, copied from its active method.
// - revision: a new inactive revision of the item (Items app contract),
//   with a draft copy of its method.
// - new_part: a new inactive item, optionally replacing an existing one,
//   with a draft method when it is made in-house.
// Drafts are owned by the change request (item_method.change_id), so the
// method lock freezes them with the change request's stage. All writes
// lock the change request row first and work only in draft.

export const ITEM_ALREADY_ADDED =
  "This item is already part of this change request";
export const ITEM_DRAFT_OF_CHANGE =
  "This item is a draft of a change request. Change the released item instead.";
export const NO_METHOD_TO_VERSION =
  "This item is bought or stocked and has no make method, so there is no version to change. Make a new revision of it instead.";
export const NEW_ITEM_IN_USE =
  "The new item is already used elsewhere (for example on a bill of materials), so it can't be discarded. Remove that use first.";

type AddBody = z.infer<typeof addChangeItemBody>;
type UpdateBody = z.infer<typeof updateChangeItemBody>;

/** What the transaction created, announced after the commit. */
export type ItemSideEffects = {
  createdItems: { row: ItemRow; kind: "created" | "revision_created" }[];
  touchedMethods: { workspaceId: string; itemId: string; methodId: string }[];
  deletedItems: ItemRow[];
};

export function emptySideEffects(): ItemSideEffects {
  return { createdItems: [], touchedMethods: [], deletedItems: [] };
}

export async function announceSideEffects(
  effects: ItemSideEffects,
  userId: string | null,
) {
  for (const { row, kind } of effects.createdItems) {
    await publishItemEvent(
      kind === "created" ? "item.created" : "item.revision_created",
      row,
      userId,
      { kind: row.kind, changeRequestId: row.createdByChangeId },
    );
  }
  for (const method of effects.touchedMethods) {
    await publishMethodUpdated(
      method.workspaceId,
      method.itemId,
      method.methodId,
      userId,
    );
  }
  for (const row of effects.deletedItems) {
    await publishItemEvent("item.deleted", row, userId);
  }
}

async function loadItemInWorkspace(
  tx: Transaction,
  workspaceId: string,
  itemId: string,
) {
  const [item] = await tx
    .select()
    .from(itemTable)
    .where(
      and(eq(itemTable.id, itemId), eq(itemTable.workspaceId, workspaceId)),
    )
    .limit(1);
  if (!item) throw new HTTPException(404, { message: "Item not found" });
  return item;
}

/** The method a draft starts from: the active one, else the newest draft. */
async function baseMethodOf(tx: Transaction, itemId: string) {
  const [method] = await tx
    .select({ id: itemMethodTable.id, status: itemMethodTable.status })
    .from(itemMethodTable)
    .where(
      and(
        eq(itemMethodTable.itemId, itemId),
        ne(itemMethodTable.status, "archived"),
        // A draft another change request owns is not a base.
        sql`(${itemMethodTable.status} = 'active' or ${itemMethodTable.changeId} is null)`,
      ),
    )
    .orderBy(
      sql`(${itemMethodTable.status} = 'active') desc`,
      desc(itemMethodTable.version),
    )
    .limit(1);
  return method ?? null;
}

/**
 * An empty draft method owned by the change request, for an item with no
 * method yet. Same locks as every method write (BOM structure, then the
 * item's versions).
 */
async function emptyDraft(
  tx: Transaction,
  input: {
    workspaceId: string;
    itemId: string;
    changeId: string;
    actorId: string;
  },
) {
  await lockBomStructure(tx, input.workspaceId);
  const versions = await lockItemMethods(tx, input.itemId);
  const [created] = await tx
    .insert(itemMethodTable)
    .values({
      workspaceId: input.workspaceId,
      itemId: input.itemId,
      version: nextVersion(versions),
      status: "draft",
      changeId: input.changeId,
      createdBy: input.actorId,
    })
    .returning();
  if (!created) throw new Error("The draft method was not saved");
  await writeItemHistory(tx, {
    workspaceId: input.workspaceId,
    itemId: input.itemId,
    action: "method_created",
    actorId: input.actorId,
    changes: {
      version: { from: null, to: created.version },
      changeRequestId: input.changeId,
    },
  });
  return created;
}

async function nextPosition(tx: Transaction, changeRequestId: string) {
  const [row] = await tx
    .select({
      count: sql<number>`count(*)::int`,
      max: sql<number>`coalesce(max(${changeRequestItemTable.position}), -1)::int`,
    })
    .from(changeRequestItemTable)
    .where(eq(changeRequestItemTable.changeRequestId, changeRequestId));
  if ((row?.count ?? 0) >= MAX_ITEMS_PER_CHANGE) {
    throw new HTTPException(409, {
      message: `A change request holds at most ${MAX_ITEMS_PER_CHANGE} items`,
    });
  }
  return (row?.max ?? -1) + 1;
}

async function assertNotListed(
  tx: Transaction,
  changeRequestId: string,
  itemId: string,
) {
  const [row] = await tx
    .select({ id: changeRequestItemTable.id })
    .from(changeRequestItemTable)
    .where(
      and(
        eq(changeRequestItemTable.changeRequestId, changeRequestId),
        eq(changeRequestItemTable.itemId, itemId),
      ),
    )
    .limit(1);
  if (row) throw new HTTPException(409, { message: ITEM_ALREADY_ADDED });
}

/** The draft of a version or revision change, inside the caller's tx. */
async function draftFor(
  tx: Transaction,
  input: {
    cr: LockedChangeRequest;
    item: ItemRow;
    changeType: "version" | "revision";
    actorId: string;
    effects: ItemSideEffects;
  },
) {
  const { cr, item, actorId, effects } = input;
  const base = await baseMethodOf(tx, item.id);
  if (input.changeType === "version" && !base && item.supply !== "make") {
    throw new HTTPException(422, { message: NO_METHOD_TO_VERSION });
  }
  if (input.changeType === "revision") {
    const created = await createRevision(tx, {
      itemId: item.id,
      actorId,
      changeId: cr.id,
    });
    effects.createdItems.push({ row: created.item, kind: "revision_created" });
    let methodId = created.methodId;
    if (!methodId && created.item.supply === "make") {
      methodId = (
        await emptyDraft(tx, {
          workspaceId: cr.workspaceId,
          itemId: created.item.id,
          changeId: cr.id,
          actorId,
        })
      ).id;
    }
    if (methodId) {
      effects.touchedMethods.push({
        workspaceId: cr.workspaceId,
        itemId: created.item.id,
        methodId,
      });
    }
    return {
      newItemId: created.item.id,
      draftMethodId: methodId,
      baseMethodId: base?.id ?? null,
    };
  }
  const draft = base
    ? (
        await copyMethod(tx, {
          fromMethodId: base.id,
          toItemId: item.id,
          status: "draft",
          changeId: cr.id,
          actorId,
        })
      ).method
    : await emptyDraft(tx, {
        workspaceId: cr.workspaceId,
        itemId: item.id,
        changeId: cr.id,
        actorId,
      });
  effects.touchedMethods.push({
    workspaceId: cr.workspaceId,
    itemId: item.id,
    methodId: draft.id,
  });
  return {
    newItemId: null,
    draftMethodId: draft.id,
    baseMethodId: base?.id ?? null,
  };
}

/**
 * Adds one affected item with its draft, inside the caller's transaction
 * (the change request row is already locked and in draft).
 */
export async function addItemInTx(
  tx: Transaction,
  input: {
    cr: LockedChangeRequest;
    actorId: string;
    body: AddBody;
    effects: ItemSideEffects;
  },
) {
  const { cr, actorId, body, effects } = input;
  const position = await nextPosition(tx, cr.id);
  const source = body.itemId
    ? await loadItemInWorkspace(tx, cr.workspaceId, body.itemId)
    : null;
  if (source) {
    if (source.createdByChangeId && source.revisionStatus === "draft") {
      throw new HTTPException(409, { message: ITEM_DRAFT_OF_CHANGE });
    }
    await assertNotListed(tx, cr.id, source.id);
  }

  let values: {
    newItemId: string | null;
    draftMethodId: string | null;
    baseMethodId: string | null;
  };
  if (body.changeType === "new_part") {
    const part = body.newPart;
    if (!part) throw new HTTPException(400, { message: "newPart: required" });
    const created = await createItemInTx(tx, {
      workspaceId: cr.workspaceId,
      userId: actorId,
      number: part.number ?? null,
      kind: part.kind,
      name: part.name,
      description: part.description ?? null,
      unitId: part.unitId ?? null,
      supply: part.supply,
      categoryId: part.categoryId ?? null,
      createdByChangeId: cr.id,
    });
    effects.createdItems.push({ row: created, kind: "created" });
    let draftMethodId: string | null = null;
    let baseMethodId: string | null = null;
    if (created.supply === "make") {
      const base = source ? await baseMethodOf(tx, source.id) : null;
      baseMethodId = base?.id ?? null;
      const draft = base
        ? (
            await copyMethod(tx, {
              fromMethodId: base.id,
              toItemId: created.id,
              status: "draft",
              changeId: cr.id,
              actorId,
            })
          ).method
        : await emptyDraft(tx, {
            workspaceId: cr.workspaceId,
            itemId: created.id,
            changeId: cr.id,
            actorId,
          });
      draftMethodId = draft.id;
      effects.touchedMethods.push({
        workspaceId: cr.workspaceId,
        itemId: created.id,
        methodId: draft.id,
      });
    }
    values = { newItemId: created.id, draftMethodId, baseMethodId };
  } else {
    if (!source) throw new HTTPException(400, { message: "itemId: required" });
    values = await draftFor(tx, {
      cr,
      item: source,
      changeType: body.changeType,
      actorId,
      effects,
    });
  }

  const [row] = await tx
    .insert(changeRequestItemTable)
    .values({
      workspaceId: cr.workspaceId,
      changeRequestId: cr.id,
      changeType: body.changeType,
      itemId: source?.id ?? null,
      newItemId: values.newItemId,
      draftMethodId: values.draftMethodId,
      baseMethodId: values.baseMethodId,
      note: body.note ?? null,
      position,
      createdBy: actorId,
    })
    .returning();
  if (!row) throw new Error("The affected item was not saved");
  await writeHistory(tx, {
    workspaceId: cr.workspaceId,
    changeRequestId: cr.id,
    action: "item_added",
    actorId,
    changes: {
      changeItemId: row.id,
      changeType: row.changeType,
      itemId: row.itemId,
      newItemId: row.newItemId,
    },
  });
  return row;
}

/**
 * Throws away what an affected item drafted: its draft method while the
 * change request still owns it, and an item it minted (new part or
 * revision) that was never released.
 */
export async function discardDrafts(
  tx: Transaction,
  input: {
    changeRequestId: string;
    row: ChangeItemRow;
    actorId: string | null;
    effects: ItemSideEffects;
  },
) {
  const { row, effects } = input;
  if (row.draftMethodId) {
    await releaseOperations(tx, { methodId: row.draftMethodId });
    await tx
      .delete(itemMethodTable)
      .where(
        and(
          eq(itemMethodTable.id, row.draftMethodId),
          eq(itemMethodTable.changeId, input.changeRequestId),
          eq(itemMethodTable.status, "draft"),
        ),
      );
  }
  if (!row.newItemId) return;
  const [minted] = await tx
    .select()
    .from(itemTable)
    .where(
      and(
        eq(itemTable.id, row.newItemId),
        eq(itemTable.createdByChangeId, input.changeRequestId),
        eq(itemTable.revisionStatus, "draft"),
      ),
    )
    .for("update");
  if (!minted) return;
  try {
    await removeItemPlatformData(tx, {
      workspaceId: minted.workspaceId,
      itemId: minted.id,
    });
    await tx.delete(itemTable).where(eq(itemTable.id, minted.id));
  } catch (error) {
    if (pgCode(error) === "23503") {
      throw new HTTPException(409, { message: NEW_ITEM_IN_USE });
    }
    throw error;
  }
  // The revision this one followed stays current; a new number had none.
  await writeItemHistory(tx, {
    workspaceId: minted.workspaceId,
    itemId: minted.id,
    action: "deleted",
    actorId: input.actorId,
    changes: {
      number: minted.number,
      revision: minted.revision,
      changeRequestId: input.changeRequestId,
    },
  });
  effects.deletedItems.push(minted);
}

/**
 * Every draft method a change request owns, before the items it made go: a
 * new part used in another draft of the same change would otherwise look in
 * use and stop the delete, or be left behind.
 */
export async function deleteDraftMethodsOf(
  tx: Transaction,
  changeRequestId: string,
) {
  const drafts = and(
    eq(itemMethodTable.changeId, changeRequestId),
    eq(itemMethodTable.status, "draft"),
  );
  const rows = await tx
    .select({ id: itemMethodTable.id })
    .from(itemMethodTable)
    .where(drafts);
  for (const row of rows) await releaseOperations(tx, { methodId: row.id });
  await tx.delete(itemMethodTable).where(drafts);
}

/**
 * Before change requests' tasks are deleted for good: their draft methods
 * and unreleased new items, which the cascade would only orphan. Each item
 * runs in a savepoint: a new item already used elsewhere stays (the foreign
 * key clears its link to the change) instead of failing the purge.
 */
export async function discardChangeRequestDrafts(
  tx: Transaction,
  changeRequestIds: readonly string[],
) {
  for (const changeRequestId of changeRequestIds) {
    try {
      await tx.transaction((savepoint) =>
        deleteDraftMethodsOf(savepoint, changeRequestId),
      );
    } catch (error) {
      // An inspection plan checks a draft: the drafts stay, the purge goes on.
      if (!(error instanceof HTTPException && error.status === 409)) {
        throw error;
      }
    }
    for (const row of await itemsOfChange(tx, changeRequestId)) {
      try {
        await tx.transaction((savepoint) =>
          discardDrafts(savepoint, {
            changeRequestId,
            row,
            actorId: null,
            effects: emptySideEffects(),
          }),
        );
      } catch (error) {
        const inUse =
          (error instanceof HTTPException && error.status === 409) ||
          pgCode(error) === "23503";
        if (!inUse) throw error;
      }
    }
  }
}

// --- Route-level writes -----------------------------------------------------

async function finish(
  changeRequestId: string,
  userId: string,
  effects: ItemSideEffects,
  extra: Record<string, unknown>,
) {
  await announceSideEffects(effects, userId);
  const base = await eventBase(changeRequestId, userId);
  if (base)
    await publishChangeEvent("change_request.items_changed", base, extra);
}

export async function addChangeItem(input: {
  changeRequestId: string;
  userId: string;
  body: AddBody;
}) {
  const effects = emptySideEffects();
  const row = await db.transaction(async (tx) => {
    const cr = await lockChangeRequest(tx, input.changeRequestId);
    assertDraftStage(cr.stage);
    const added = await addItemInTx(tx, {
      cr,
      actorId: input.userId,
      body: input.body,
      effects,
    });
    await touch(tx, cr.id);
    return added;
  });
  await finish(input.changeRequestId, input.userId, effects, {
    changeItemId: row.id,
    action: "added",
  });
  return row;
}

async function touch(tx: Transaction, changeRequestId: string) {
  await tx
    .update(changeRequestTable)
    .set({ updatedAt: new Date() })
    .where(eq(changeRequestTable.id, changeRequestId));
}

const DATE_ORDER =
  "The replacement's start date can't be before the old item's end date";

export async function updateChangeItem(input: {
  changeRequestId: string;
  changeItemId: string;
  userId: string;
  body: UpdateBody;
}) {
  const { body } = input;
  const effects = emptySideEffects();
  const changed = await db.transaction(async (tx) => {
    const cr = await lockChangeRequest(tx, input.changeRequestId);
    assertDraftStage(cr.stage);
    const [row] = await tx
      .select()
      .from(changeRequestItemTable)
      .where(
        and(
          eq(changeRequestItemTable.id, input.changeItemId),
          eq(changeRequestItemTable.changeRequestId, cr.id),
        ),
      )
      .for("update");
    if (!row)
      throw new HTTPException(404, { message: "Affected item not found" });

    const patch: Partial<typeof changeRequestItemTable.$inferInsert> = {};
    const fields: string[] = [];

    if (body.changeType && body.changeType !== row.changeType) {
      if (row.changeType === "new_part" || !row.itemId) {
        throw new HTTPException(400, {
          message:
            "A new part stays a new part; remove it and add the item instead",
        });
      }
      await discardDrafts(tx, {
        changeRequestId: cr.id,
        row,
        actorId: input.userId,
        effects,
      });
      const item = await loadItemInWorkspace(tx, cr.workspaceId, row.itemId);
      const drafted = await draftFor(tx, {
        cr,
        item,
        changeType: body.changeType,
        actorId: input.userId,
        effects,
      });
      Object.assign(patch, drafted, { changeType: body.changeType });
      fields.push("changeType");
    }

    const cutover =
      body.supersessionMode !== undefined ||
      body.discontinuedOn !== undefined ||
      body.effectiveFrom !== undefined;
    if (cutover) {
      if (row.changeType !== "new_part" || !row.itemId) {
        throw new HTTPException(400, {
          message: "Cutover dates apply to a new part that replaces an item",
        });
      }
      const mode =
        body.supersessionMode !== undefined
          ? body.supersessionMode
          : row.supersessionMode;
      const discontinuedOn =
        body.discontinuedOn !== undefined
          ? body.discontinuedOn
          : row.discontinuedOn;
      const effectiveFrom =
        body.effectiveFrom !== undefined
          ? body.effectiveFrom
          : row.effectiveFrom;
      if (discontinuedOn && effectiveFrom && effectiveFrom < discontinuedOn) {
        throw new HTTPException(400, { message: DATE_ORDER });
      }
      patch.supersessionMode = mode ?? null;
      patch.discontinuedOn = mode ? (discontinuedOn ?? null) : null;
      patch.effectiveFrom = mode ? (effectiveFrom ?? null) : null;
      fields.push("cutover");
    }
    if (body.note !== undefined) {
      patch.note = body.note;
      fields.push("note");
    }
    if (fields.length === 0) return { row, fields };
    const [updated] = await tx
      .update(changeRequestItemTable)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(changeRequestItemTable.id, row.id))
      .returning();
    await writeHistory(tx, {
      workspaceId: cr.workspaceId,
      changeRequestId: cr.id,
      action: "item_updated",
      actorId: input.userId,
      changes: { changeItemId: row.id, fields },
    });
    await touch(tx, cr.id);
    return { row: updated ?? row, fields };
  });
  if (changed.fields.length > 0) {
    await finish(input.changeRequestId, input.userId, effects, {
      changeItemId: changed.row.id,
      action: "updated",
      changed: changed.fields,
    });
  }
  return changed.row;
}

export async function removeChangeItem(input: {
  changeRequestId: string;
  changeItemId: string;
  userId: string;
}) {
  const effects = emptySideEffects();
  await db.transaction(async (tx) => {
    const cr = await lockChangeRequest(tx, input.changeRequestId);
    assertDraftStage(cr.stage);
    const [row] = await tx
      .select()
      .from(changeRequestItemTable)
      .where(
        and(
          eq(changeRequestItemTable.id, input.changeItemId),
          eq(changeRequestItemTable.changeRequestId, cr.id),
        ),
      )
      .for("update");
    if (!row)
      throw new HTTPException(404, { message: "Affected item not found" });
    await discardDrafts(tx, {
      changeRequestId: cr.id,
      row,
      actorId: input.userId,
      effects,
    });
    await tx
      .delete(changeRequestItemTable)
      .where(eq(changeRequestItemTable.id, row.id));
    await writeHistory(tx, {
      workspaceId: cr.workspaceId,
      changeRequestId: cr.id,
      action: "item_removed",
      actorId: input.userId,
      changes: {
        changeItemId: row.id,
        changeType: row.changeType,
        itemId: row.itemId,
        newItemId: row.newItemId,
      },
    });
    await touch(tx, cr.id);
  });
  await finish(input.changeRequestId, input.userId, effects, {
    changeItemId: input.changeItemId,
    action: "removed",
  });
  return { id: input.changeItemId, deleted: true as const };
}

/** Affected items in order, for loops that discard or release them. */
export function itemsOfChange(tx: Transaction, changeRequestId: string) {
  return tx
    .select()
    .from(changeRequestItemTable)
    .where(eq(changeRequestItemTable.changeRequestId, changeRequestId))
    .orderBy(
      asc(changeRequestItemTable.position),
      asc(changeRequestItemTable.id),
    );
}

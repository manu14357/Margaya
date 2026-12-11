import {
  compareDecimal,
  fitsQuantityColumn,
  isDecimalString,
  roundDecimal,
} from "@margaya/apps";
import { and, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  itemCostTable,
  itemTable,
  workspaceCompanyProfileTable,
} from "../database/schema";
import { publishItemEvent } from "../item/items";
import { writeItemHistory } from "../item/platform";
import type { PostingContext, Transaction } from "../utils/posting";

// What one unit of an item costs now, in the item's own unit and the
// company's currency. This file is the only writer of item_cost:
//
// - a purchase writes it (recordPurchaseCost), unless a person locked the
//   cost or the purchase is in another currency (there is no conversion);
// - a person writes it (setItemCost) and may lock it, so purchases leave it
//   alone until someone unlocks or clears it.
//
// Amounts never leave through events, history, logs, webhooks or MCP. Reads
// need cost:read. History says that the cost changed and why, not the value.

export type ItemCostRow = typeof itemCostTable.$inferSelect;

const COST_SCALE = 6;
const DEFAULT_CURRENCY = "USD";

/** The currency item costs are kept in: the company's. */
export async function companyCurrency(
  executor: typeof db | Transaction,
  workspaceId: string,
): Promise<string> {
  const [row] = await executor
    .select({ currency: workspaceCompanyProfileTable.currency })
    .from(workspaceCompanyProfileTable)
    .where(eq(workspaceCompanyProfileTable.workspaceId, workspaceId))
    .limit(1);
  return row?.currency ?? DEFAULT_CURRENCY;
}

function checkedCost(value: string): string {
  if (
    !isDecimalString(value) ||
    value.startsWith("-") ||
    !fitsQuantityColumn(value)
  ) {
    throw new HTTPException(400, {
      message: "unitCost: zero or more, as a decimal number",
    });
  }
  return roundDecimal(value, COST_SCALE);
}

type LockedItem = {
  id: string;
  workspaceId: string;
  number: string;
  revision: string;
};

/** Locks the item's row, so two writers of its cost take turns. */
async function lockItem(
  tx: Transaction,
  workspaceId: string,
  itemId: string,
): Promise<{ item: LockedItem; cost: ItemCostRow | null } | null> {
  const [item] = await tx
    .select({
      id: itemTable.id,
      workspaceId: itemTable.workspaceId,
      number: itemTable.number,
      revision: itemTable.revision,
    })
    .from(itemTable)
    .where(
      and(eq(itemTable.id, itemId), eq(itemTable.workspaceId, workspaceId)),
    )
    .limit(1)
    .for("no key update");
  if (!item) return null;
  const [cost] = await tx
    .select()
    .from(itemCostTable)
    .where(eq(itemCostTable.itemId, itemId))
    .limit(1);
  return { item, cost: cost ?? null };
}

/** Tells open item pages to refetch; the event names no amount. */
async function publishCostChange(
  item: LockedItem | null,
  userId: string | null,
) {
  if (item) {
    await publishItemEvent("item.updated", item, userId, { changed: ["cost"] });
  }
}

/**
 * Takes a price paid as the item's cost, in the purchase's transaction.
 * `unitCost` is for one of the item's own unit, in `currency`. Does nothing
 * when a person locked the cost, when the currency is not the company's, or
 * when the item is gone: a purchase never fails because of its cost. It locks
 * the item, so call it for several items in lockOrder().
 */
export async function recordPurchaseCost(
  { tx, afterCommit }: PostingContext,
  input: {
    workspaceId: string;
    userId: string | null;
    itemId: string;
    unitCost: string;
    currency: string;
    /** The purchase order the price comes from. */
    sourceId: string;
  },
): Promise<void> {
  const unitCost = checkedCost(input.unitCost);
  if (input.currency !== (await companyCurrency(tx, input.workspaceId))) return;
  const locked = await lockItem(tx, input.workspaceId, input.itemId);
  if (!locked || locked.cost?.locked) return;
  const { item, cost: current } = locked;
  const unchanged =
    current &&
    current.currency === input.currency &&
    compareDecimal(current.unitCost, unitCost, COST_SCALE) === 0;
  const values = {
    unitCost,
    currency: input.currency,
    source: "purchase" as const,
    sourceId: input.sourceId,
    updatedBy: input.userId,
    updatedAt: new Date(),
  };
  await tx
    .insert(itemCostTable)
    .values({
      itemId: input.itemId,
      workspaceId: input.workspaceId,
      locked: false,
      ...values,
    })
    .onConflictDoUpdate({ target: itemCostTable.itemId, set: values });
  if (unchanged) return;
  await writeItemHistory(tx, {
    workspaceId: input.workspaceId,
    itemId: input.itemId,
    action: "cost_updated",
    actorId: input.userId,
    changes: { source: "purchase" },
  });
  afterCommit(() => publishCostChange(item, input.userId));
}

export async function loadItemCost(
  workspaceId: string,
  itemId: string,
): Promise<ItemCostRow | null> {
  const [row] = await db
    .select()
    .from(itemCostTable)
    .where(
      and(
        eq(itemCostTable.itemId, itemId),
        eq(itemCostTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  return row ?? null;
}

/** A person sets the cost. `locked` keeps purchases from changing it. */
export async function setItemCost(input: {
  workspaceId: string;
  userId: string;
  itemId: string;
  unitCost: string;
  locked: boolean;
}): Promise<void> {
  const unitCost = checkedCost(input.unitCost);
  const item = await db.transaction(async (tx) => {
    const locked = await lockItem(tx, input.workspaceId, input.itemId);
    if (!locked) throw new HTTPException(404, { message: "Item not found" });
    const { cost: current } = locked;
    const currency = await companyCurrency(tx, input.workspaceId);
    const sameCost =
      current !== null &&
      current.currency === currency &&
      compareDecimal(current.unitCost, unitCost, COST_SCALE) === 0;
    const values = {
      unitCost,
      currency,
      // Only locking a purchase's cost keeps where the number came from.
      source: sameCost ? current.source : ("manual" as const),
      sourceId: sameCost ? current.sourceId : null,
      locked: input.locked,
      updatedBy: input.userId,
      updatedAt: new Date(),
    };
    await tx
      .insert(itemCostTable)
      .values({
        itemId: input.itemId,
        workspaceId: input.workspaceId,
        ...values,
      })
      .onConflictDoUpdate({ target: itemCostTable.itemId, set: values });
    if (sameCost && current.locked === input.locked) return null;
    await writeItemHistory(tx, {
      workspaceId: input.workspaceId,
      itemId: input.itemId,
      action: sameCost
        ? input.locked
          ? "cost_locked"
          : "cost_unlocked"
        : "cost_updated",
      actorId: input.userId,
      changes: { source: "manual", locked: input.locked },
    });
    return locked.item;
  });
  await publishCostChange(item, input.userId);
}

/** Removes the cost; the next purchase sets it again. */
export async function clearItemCost(input: {
  workspaceId: string;
  userId: string;
  itemId: string;
}): Promise<void> {
  const item = await db.transaction(async (tx) => {
    const locked = await lockItem(tx, input.workspaceId, input.itemId);
    if (!locked) throw new HTTPException(404, { message: "Item not found" });
    const { cost: current } = locked;
    if (current === null) return null;
    await tx
      .delete(itemCostTable)
      .where(eq(itemCostTable.itemId, input.itemId));
    await writeItemHistory(tx, {
      workspaceId: input.workspaceId,
      itemId: input.itemId,
      action: "cost_cleared",
      actorId: input.userId,
    });
    return locked.item;
  });
  await publishCostChange(item, input.userId);
}

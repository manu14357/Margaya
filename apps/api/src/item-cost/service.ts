import {
  addDecimal,
  compareDecimal,
  fitsQuantityColumn,
  isDecimalString,
  roundDecimal,
} from "@margaya/apps";
import { and, asc, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  type ItemCostEntryKind,
  type ItemCostSource,
  inventoryBalanceTable,
  itemCostEntryTable,
  itemCostTable,
  itemTable,
  workspaceCompanyProfileTable,
} from "../database/schema";
import { setReceiptLayerCost } from "../finance/fifo";
import { publishItemEvent } from "../item/items";
import { writeItemHistory } from "../item/platform";
import type { PostingContext, Transaction } from "../utils/posting";
import {
  averageCost,
  averageWithout,
  replayAverage,
  replayStart,
} from "./average";

// What one unit of an item costs now, in the item's own unit and the
// company's currency. This file is the only writer of item_cost, and the
// moving average is the only method:
//
// - a purchase or a work order's output averages its cost with what is on
//   hand (recordPurchaseCost, recordProductionCost). Nothing on hand, or less
//   than nothing: the new cost counts alone. Taking a receipt back replays
//   the average without it, as if it never arrived (takeBackReceiptCost),
//   from the history in item_cost_entry;
// - a person writes it (setItemCost) and may lock it, so receipts leave it
//   alone until someone unlocks or clears it.
//
// A cost in another currency is never taken as it is: a purchase converts it
// first, with the exchange rate of the day it arrived.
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

/** On hand everywhere in the workspace, read after the item is locked. */
async function onHandOf(tx: Transaction, itemId: string): Promise<string> {
  const [row] = await tx
    .select({
      onHand: sql<string>`coalesce(sum(${inventoryBalanceTable.onHand}), 0)`,
    })
    .from(inventoryBalanceTable)
    .where(eq(inventoryBalanceTable.itemId, itemId));
  return row?.onHand ?? "0";
}

type ReceiptCost = {
  workspaceId: string;
  userId: string | null;
  itemId: string;
  /** For one of the item's own unit, in `currency`. */
  unitCost: string;
  currency: string;
  /** The purchase order or work order it comes from. */
  sourceId: string;
  /**
   * Which receipt: the stock document of a purchase, the document line of a
   * work order's output. Lets a void find it in the history again.
   */
  receiptKey?: string | null;
  /**
   * How much of it is in stock already, in the item's own unit. Null: no
   * stock was written, so there is nothing to average with.
   */
  stocked: string | null;
};

/** Writes a cost a receipt made, unless it is the one that stands. */
async function writeReceiptCost(
  { tx, afterCommit }: PostingContext,
  input: {
    item: LockedItem;
    current: ItemCostRow | null;
    unitCost: string;
    currency: string;
    source: ItemCostSource;
    sourceId: string;
    userId: string | null;
  },
): Promise<void> {
  const { item, current } = input;
  const values = {
    unitCost: input.unitCost,
    currency: input.currency,
    source: input.source,
    sourceId: input.sourceId,
    updatedBy: input.userId,
    updatedAt: new Date(),
  };
  await tx
    .insert(itemCostTable)
    .values({
      itemId: item.id,
      workspaceId: item.workspaceId,
      locked: false,
      ...values,
    })
    .onConflictDoUpdate({ target: itemCostTable.itemId, set: values });
  if (
    current?.currency === input.currency &&
    compareDecimal(current.unitCost, input.unitCost, COST_SCALE) === 0
  ) {
    return;
  }
  await writeItemHistory(tx, {
    workspaceId: item.workspaceId,
    itemId: item.id,
    action: "cost_updated",
    actorId: input.userId,
    changes: { source: input.source },
  });
  afterCommit(() => publishCostChange(item, input.userId));
}

type NewCostEntry = {
  kind: ItemCostEntryKind;
  receiptKey?: string | null;
  reversesEntry?: number | null;
  quantity?: string | null;
  unitCost?: string | null;
  currency?: string | null;
  onHandBefore?: string | null;
};

/**
 * Writes one row of the item's cost history; the caller holds the item's
 * lock. The first row of an item that already has a cost starts with that
 * cost, so a replay never starts from nothing it did not know.
 */
async function writeCostEntry(
  tx: Transaction,
  item: LockedItem,
  current: ItemCostRow | null,
  userId: string | null,
  entry: NewCostEntry,
): Promise<void> {
  if (current && entry.kind !== "opening") {
    const [any] = await tx
      .select({ id: itemCostEntryTable.id })
      .from(itemCostEntryTable)
      .where(eq(itemCostEntryTable.itemId, item.id))
      .limit(1);
    if (!any) {
      await writeCostEntry(tx, item, current, userId, {
        kind: "opening",
        unitCost: current.unitCost,
        currency: current.currency,
      });
    }
  }
  await tx.insert(itemCostEntryTable).values({
    workspaceId: item.workspaceId,
    itemId: item.id,
    createdBy: userId,
    ...entry,
  });
}

async function recordReceiptCost(
  context: PostingContext,
  source: "purchase" | "production",
  input: ReceiptCost,
): Promise<void> {
  const { tx } = context;
  const unitCost = checkedCost(input.unitCost);
  // The receipt's own price on its first-in-first-out layers.
  await setReceiptLayerCost(tx, { ...input, unitCost, source });
  if (input.currency !== (await companyCurrency(tx, input.workspaceId))) return;
  const locked = await lockItem(tx, input.workspaceId, input.itemId);
  if (!locked || locked.cost?.locked) return;
  const { item, cost: current } = locked;
  // Before this receipt, which is in the balances by now.
  const onHandBefore =
    input.stocked === null
      ? null
      : addDecimal(await onHandOf(tx, item.id), `-${input.stocked}`);
  await writeCostEntry(tx, item, current, input.userId, {
    kind: source,
    receiptKey: input.receiptKey ?? null,
    quantity: input.stocked,
    unitCost,
    currency: input.currency,
    onHandBefore,
  });
  await writeReceiptCost(context, {
    item,
    current,
    unitCost:
      onHandBefore === null || input.stocked === null
        ? unitCost
        : averageCost({
            onHand: onHandBefore,
            cost:
              current?.currency === input.currency ? current.unitCost : null,
            quantity: input.stocked,
            unitCost,
          }),
    currency: input.currency,
    source,
    sourceId: input.sourceId,
    userId: input.userId,
  });
}

/**
 * Averages a price paid into the item's cost, in the purchase's transaction
 * and after its stock is written. Does nothing when a person locked the cost,
 * when the currency is not the company's, or when the item is gone: a
 * purchase never fails because of its cost. It locks the item, so call it for
 * several items in lockOrder().
 */
export function recordPurchaseCost(
  context: PostingContext,
  input: ReceiptCost,
): Promise<void> {
  return recordReceiptCost(context, "purchase", input);
}

/** The same for what a work order made, at its share of the order's cost. */
export function recordProductionCost(
  context: PostingContext,
  input: ReceiptCost,
): Promise<void> {
  return recordReceiptCost(context, "production", input);
}

/** The history a replay needs: everything from the last reset on. */
async function replayEntries(
  tx: Transaction,
  itemId: string,
  receiptEntry: number,
) {
  const resets = await tx
    .select({
      entryNumber: itemCostEntryTable.entryNumber,
      kind: itemCostEntryTable.kind,
      quantity: itemCostEntryTable.quantity,
      unitCost: itemCostEntryTable.unitCost,
      onHandBefore: itemCostEntryTable.onHandBefore,
      reversesEntry: itemCostEntryTable.reversesEntry,
    })
    .from(itemCostEntryTable)
    .where(
      and(
        eq(itemCostEntryTable.itemId, itemId),
        sql`${itemCostEntryTable.entryNumber} < ${receiptEntry}`,
        sql`(${itemCostEntryTable.kind} in ('opening', 'manual', 'cleared') or (${itemCostEntryTable.kind} in ('purchase', 'production') and ${itemCostEntryTable.quantity} is null))`,
      ),
    )
    .orderBy(desc(itemCostEntryTable.entryNumber))
    .limit(1);
  const start = replayStart(resets, receiptEntry);
  return tx
    .select({
      entryNumber: itemCostEntryTable.entryNumber,
      kind: itemCostEntryTable.kind,
      quantity: itemCostEntryTable.quantity,
      unitCost: itemCostEntryTable.unitCost,
      onHandBefore: itemCostEntryTable.onHandBefore,
      reversesEntry: itemCostEntryTable.reversesEntry,
    })
    .from(itemCostEntryTable)
    .where(
      and(
        eq(itemCostEntryTable.itemId, itemId),
        gte(itemCostEntryTable.entryNumber, start),
      ),
    )
    .orderBy(asc(itemCostEntryTable.entryNumber));
}

/**
 * Takes a receipt back out of the average, before its stock moves back: the
 * average is replayed from its history as if the receipt never arrived,
 * whatever came after it. A cost a person locked stays; the
 * takeback is still written, so a later replay knows. A receipt from before
 * the history was kept is taken out only while it is what the cost stands on.
 */
export async function takeBackReceiptCost(
  context: PostingContext,
  input: ReceiptCost & { source: "purchase" | "production" },
): Promise<void> {
  const { tx } = context;
  if (input.stocked === null) return;
  const locked = await lockItem(tx, input.workspaceId, input.itemId);
  if (!locked) return;
  const [receipt] = input.receiptKey
    ? await tx
        .select({
          entryNumber: itemCostEntryTable.entryNumber,
          currency: itemCostEntryTable.currency,
        })
        .from(itemCostEntryTable)
        .where(
          and(
            eq(itemCostEntryTable.itemId, input.itemId),
            eq(itemCostEntryTable.receiptKey, input.receiptKey),
            inArray(itemCostEntryTable.kind, [input.source]),
          ),
        )
        .orderBy(desc(itemCostEntryTable.entryNumber))
        .limit(1)
    : [];
  if (receipt) {
    const { item, cost: current } = locked;
    await writeCostEntry(tx, item, current, input.userId, {
      kind: "takeback",
      receiptKey: input.receiptKey,
      reversesEntry: receipt.entryNumber,
      quantity: input.stocked,
      currency: input.currency,
    });
    if (!current || current.locked) return;
    const unitCost = replayAverage(
      await replayEntries(tx, item.id, receipt.entryNumber),
    );
    await writeReplayedCost(context, { item, current, unitCost, input });
    return;
  }
  if (!locked.cost || locked.cost.locked) return;
  const { item, cost: current } = locked;
  if (
    current.source !== input.source ||
    current.sourceId !== input.sourceId ||
    current.currency !== input.currency
  ) {
    return;
  }
  const unitCost = averageWithout({
    onHand: await onHandOf(tx, item.id),
    cost: current.unitCost,
    quantity: input.stocked,
    unitCost: checkedCost(input.unitCost),
  });
  if (unitCost === null) return;
  await writeReceiptCost(context, { ...input, item, current, unitCost });
}

/** Writes what a replay gave; null: the item has no cost any more. */
async function writeReplayedCost(
  { tx, afterCommit }: PostingContext,
  input: {
    item: LockedItem;
    current: ItemCostRow;
    unitCost: string | null;
    input: { userId: string | null; source: "purchase" | "production" };
  },
): Promise<void> {
  const { item, current, unitCost } = input;
  const { userId, source } = input.input;
  if (unitCost === null) {
    await tx.delete(itemCostTable).where(eq(itemCostTable.itemId, item.id));
  } else if (compareDecimal(current.unitCost, unitCost, COST_SCALE) === 0) {
    return;
  } else {
    await tx
      .update(itemCostTable)
      .set({ unitCost, updatedBy: userId, updatedAt: new Date() })
      .where(eq(itemCostTable.itemId, item.id));
  }
  await writeItemHistory(tx, {
    workspaceId: item.workspaceId,
    itemId: item.id,
    action: unitCost === null ? "cost_cleared" : "cost_updated",
    actorId: userId,
    changes: { source, takenBack: true },
  });
  afterCommit(() => publishCostChange(item, userId));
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
    if (!sameCost) {
      await writeCostEntry(tx, locked.item, current, input.userId, {
        kind: "manual",
        unitCost,
        currency,
      });
    }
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
    await writeCostEntry(tx, locked.item, current, input.userId, {
      kind: "cleared",
    });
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

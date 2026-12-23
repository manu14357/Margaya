import { addDecimal, compareDecimal } from "@margaya/apps";
import { and, asc, eq, gt, inArray, or, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  inventoryBalanceTable,
  inventoryLocationTable,
  type LotPropertyValues,
  lotTable,
} from "../database/schema";
import { publishEvent } from "../events";
import {
  type Executor,
  loadStockItems,
  type StockItem,
  stockItemLabel,
} from "../inventory/catalog";
import { takeNextNumbers } from "../numbering/service";
import { recordEvents } from "../record-event";
import type { PostingContext, PostingProblem } from "../utils/posting";
import { publishLotsChange, raiseSequencePastNumber } from "./platform";
import {
  cleanProperties,
  expiryOf,
  isExpired,
  loadItemLotRules,
  loadLotProperties,
  newLotProblems,
  todayAtSites,
} from "./rules";
import {
  BATCH_SEQUENCE_KEY,
  itemLotSequence,
  LOT_EVENTS,
  LOT_RECORD_TYPE,
  SERIAL_SEQUENCE_KEY,
} from "./types";

// Lots as the rest of the API uses them. New lots are made only here. A
// person's corrections to one are in edit.ts, what merging carries over in
// split-merge.ts, its status in holds.ts, and how much of it is where belongs
// to the stock ledger.

export type LotRow = typeof lotTable.$inferSelect;

/** Which lot a line moves, and how much of it, in the item's own unit. */
export type LotQuantity = {
  /** An existing lot; or its number (a receipt may name a new one). */
  lotId?: string | null;
  number?: string | null;
  quantity: string;
  /** Receipts and outputs: what a new lot starts with. */
  expiresOn?: string | null;
  manufacturedOn?: string | null;
  supplierLot?: string | null;
  properties?: LotPropertyValues;
  /** Why expired stock is used, when the policy asks for a reason. */
  overrideReason?: string | null;
};

/** Problems of a lot that is not there yet: asked for once it is received. */
const MISSING_DETAILS = new Set(["lot_expiry_missing", "lot_property_missing"]);

/** Published per new lot: LOT_EVENTS.created. */
export type LotCreatedEvent = {
  workspaceId: string;
  userId: string | null;
  lotId: string;
  itemId: string;
  number: string;
};

const PER_QUERY = 1_000;

function batches<T>(rows: readonly T[]): T[][] {
  const result: T[][] = [];
  for (let start = 0; start < rows.length; start += PER_QUERY) {
    result.push(rows.slice(start, start + PER_QUERY));
  }
  return result;
}

const lower = (number: string) => number.toLowerCase();

/** Lots of the workspace by id; ids of other workspaces are left out. */
export async function loadLots(
  executor: Executor,
  workspaceId: string,
  lotIds: readonly string[],
): Promise<Map<string, LotRow>> {
  const found = new Map<string, LotRow>();
  for (const ids of batches([...new Set(lotIds)])) {
    const rows = await executor
      .select()
      .from(lotTable)
      .where(
        and(eq(lotTable.workspaceId, workspaceId), inArray(lotTable.id, ids)),
      );
    for (const row of rows) found.set(row.id, row);
  }
  return found;
}

/** Lots of one item by number in lower case; unknown numbers are left out. */
export async function findLotsByNumber(
  executor: Executor,
  itemId: string,
  numbers: readonly string[],
): Promise<Map<string, LotRow>> {
  const found = new Map<string, LotRow>();
  for (const names of batches([...new Set(numbers.map(lower))])) {
    const rows = await executor
      .select()
      .from(lotTable)
      .where(
        and(
          eq(lotTable.itemId, itemId),
          inArray(sql`lower(${lotTable.number})`, names),
        ),
      );
    for (const row of rows) found.set(lower(row.number), row);
  }
  return found;
}

export const isTracked = (item: Pick<StockItem, "tracking">): boolean =>
  item.tracking === "batch" || item.tracking === "serial";

const sequenceOf = (
  item: Pick<StockItem, "id" | "tracking">,
  ownNumbers: boolean,
) =>
  ownNumbers
    ? itemLotSequence(item.id)
    : item.tracking === "serial"
      ? SERIAL_SEQUENCE_KEY
      : BATCH_SEQUENCE_KEY;

/**
 * The next free numbers of the item's own sequence, or of the workspace's:
 * those another lot of the item has already are passed over.
 */
export async function takeLotNumbers(
  tx: PostingContext["tx"],
  input: {
    workspaceId: string;
    item: StockItem;
    count: number;
    /** Numbers used in this same request, in any case. */
    taken?: Iterable<string>;
  },
): Promise<string[]> {
  const { workspaceId, item, count } = input;
  if (count <= 0) return [];
  const rules = await loadItemLotRules(tx, workspaceId, [item.id]);
  const sequenceKey = sequenceOf(item, rules.get(item.id)?.ownNumbers ?? false);
  const taken = new Set([...(input.taken ?? [])].map(lower));
  const numbers: string[] = [];
  // Numbers people typed may stand in the way; each round passes them.
  for (let round = 0; numbers.length < count && round < 20; round += 1) {
    const drawn = await takeNextNumbers(tx, {
      workspaceId,
      sequenceKey,
      count: count - numbers.length,
    });
    const known = await findLotsByNumber(tx, item.id, drawn);
    for (const number of drawn) {
      const key = lower(number);
      if (known.has(key) || taken.has(key)) continue;
      taken.add(key);
      numbers.push(number);
    }
  }
  if (numbers.length < count) {
    throw new HTTPException(409, {
      message: `The next numbers of ${stockItemLabel(item)} are taken. Raise the counter of its sequence.`,
    });
  }
  return numbers;
}

/**
 * Creates lots of one batch or serial item. A lot without a number takes the
 * next one of the item's or the workspace's sequence. 409 when a number is
 * taken; 400 when a required property is missing, unless the lots are units
 * of a work order that are not made yet.
 */
export async function createLots(
  context: PostingContext,
  input: {
    workspaceId: string;
    userId: string | null;
    itemId: string;
    lots: Omit<LotQuantity, "lotId" | "quantity" | "overrideReason">[];
    /** YYYY-MM-DD: a fixed shelf life counts from the day it was made. */
    madeOn: string;
    supplierName?: string | null;
    sourceDocumentId?: string | null;
    workOrderId?: string | null;
    /** Split from stock that is there already: nothing is asked again. */
    fromExisting?: boolean;
  },
): Promise<LotRow[]> {
  const { tx, afterCommit } = context;
  const { workspaceId, userId, itemId, lots } = input;
  if (lots.length === 0) return [];
  const item = (await loadStockItems(tx, workspaceId, [itemId])).get(itemId);
  if (!item) throw new HTTPException(400, { message: "Item not found" });
  if (!isTracked(item)) {
    throw new HTTPException(400, {
      message: `${stockItemLabel(item)} is not tracked by batch or serial`,
    });
  }
  const rules = (await loadItemLotRules(tx, workspaceId, [itemId])).get(itemId);
  if (!rules) throw new Error("loadItemLotRules left an item out");
  const properties = (await loadLotProperties(tx, [itemId])).get(itemId) ?? [];
  // A unit numbered when its order is released: what it still lacks is
  // asked for when it is received (receivePlannedLots).
  const planned = Boolean(input.workOrderId) && !input.sourceDocumentId;
  if (!input.fromExisting) {
    const problem = lots
      .flatMap((lot) => newLotProblems(item, rules, properties, lot))
      .find(({ code }) => !planned || !MISSING_DETAILS.has(code));
    if (problem) throw new HTTPException(400, { message: problem.message });
  }
  const typed = lots.map((lot) => lot.number?.trim() || null);
  const seen = new Set<string>();
  for (const number of typed) {
    if (!number) continue;
    if (seen.has(lower(number))) {
      throw new HTTPException(409, {
        message: `Lot number ${number} is named twice`,
      });
    }
    seen.add(lower(number));
  }
  const drawn = await takeLotNumbers(tx, {
    workspaceId,
    item,
    count: typed.filter((number) => !number).length,
    taken: seen,
  });
  // A typed number that looks like the sequence's is never given out later;
  // the last one of a run is enough to move the counter past it.
  const highest = typed.reduce<string | null>(
    (top, number) =>
      number &&
      (!top ||
        number.length > top.length ||
        (number.length === top.length && number > top))
        ? number
        : top,
    null,
  );
  if (highest) {
    await raiseSequencePastNumber(tx, {
      workspaceId,
      sequenceKey: sequenceOf(item, rules.ownNumbers),
      number: highest,
    });
  }
  let next = 0;
  const values = lots.map((lot, index) => ({
    workspaceId,
    itemId,
    number: typed[index] ?? drawn[next++] ?? "",
    kind: item.tracking === "serial" ? ("serial" as const) : ("batch" as const),
    manufacturedOn: lot.manufacturedOn ?? null,
    expiresOn:
      input.fromExisting || planned
        ? (lot.expiresOn ?? null)
        : expiryOf(rules, lot, input.madeOn),
    supplierLot: lot.supplierLot?.trim() || null,
    supplierName: input.supplierName?.trim() || null,
    properties: cleanProperties(properties, lot.properties),
    sourceDocumentId: input.sourceDocumentId ?? null,
    workOrderId: input.workOrderId ?? null,
    createdBy: userId,
  }));
  const created = new Map<string, LotRow>();
  for (const batch of batches(values)) {
    const rows = await tx
      .insert(lotTable)
      .values(batch)
      .onConflictDoNothing()
      .returning();
    for (const row of rows) created.set(row.number, row);
  }
  const missing = values.find((value) => !created.has(value.number));
  if (missing) {
    throw new HTTPException(409, {
      message: `${stockItemLabel(item)} already has a lot ${missing.number}`,
    });
  }
  const rows = values.flatMap((value) => created.get(value.number) ?? []);
  await recordEvents(
    tx,
    rows.map((row) => ({
      workspaceId,
      recordType: LOT_RECORD_TYPE,
      recordId: row.id,
      action: "created",
      actorId: userId,
      changes: {
        number: row.number,
        ...(row.expiresOn ? { expiresOn: row.expiresOn } : {}),
      },
    })),
  );
  afterCommit(() =>
    publishLotsChange({ workspaceId, lotIds: rows.map((row) => row.id) }),
  );
  afterCommit(async () => {
    for (const row of rows) {
      const event: LotCreatedEvent = {
        workspaceId,
        userId,
        lotId: row.id,
        itemId,
        number: row.number,
      };
      await publishEvent(LOT_EVENTS.created, event);
    }
  });
  return rows;
}

/** A unit numbered at release that was never received. */
export const isPlannedLot = (lot: LotRow): boolean =>
  lot.workOrderId !== null && lot.sourceDocumentId === null;

/**
 * Units numbered when their order was released come into stock: they get the
 * details typed now and their shelf life, and what is missing is a problem.
 */
export async function receivePlannedLots(
  { tx }: PostingContext,
  input: {
    item: StockItem;
    lots: { lot: LotRow; details: Omit<LotQuantity, "quantity"> }[];
    madeOn: string;
    documentId: string;
  },
): Promise<PostingProblem[]> {
  const { item, lots, madeOn, documentId } = input;
  const workspaceId = lots[0]?.lot.workspaceId;
  if (!workspaceId) return [];
  const rules = (await loadItemLotRules(tx, workspaceId, [item.id])).get(
    item.id,
  );
  if (!rules) throw new Error("loadItemLotRules left an item out");
  const properties =
    (await loadLotProperties(tx, [item.id])).get(item.id) ?? [];
  const problems: PostingProblem[] = [];
  for (const { lot, details } of lots) {
    const whole = {
      number: lot.number,
      expiresOn: details.expiresOn ?? lot.expiresOn,
      manufacturedOn: details.manufacturedOn ?? lot.manufacturedOn,
      properties: { ...lot.properties, ...details.properties },
    };
    const found = newLotProblems(item, rules, properties, whole);
    problems.push(...found);
    if (found.length > 0) continue;
    await tx
      .update(lotTable)
      .set({
        expiresOn: expiryOf(rules, whole, madeOn),
        manufacturedOn: whole.manufacturedOn ?? madeOn,
        properties: cleanProperties(properties, whole.properties),
        sourceDocumentId: documentId,
        updatedAt: new Date(),
      })
      .where(eq(lotTable.id, lot.id));
  }
  return problems;
}

/**
 * Why these lots can't be used or shipped now: on hold, rejected, expired by
 * the item's policy (today in the site's time zone). postStock runs it for
 * shipments and issues by itself; call it to warn earlier.
 */
export async function lotUseProblems(
  executor: Executor,
  input: {
    workspaceId: string;
    siteId: string;
    uses: { lotId: string; overrideReason?: string | null }[];
  },
): Promise<PostingProblem[]> {
  const { workspaceId, siteId, uses } = input;
  if (uses.length === 0) return [];
  const lots = await loadLots(
    executor,
    workspaceId,
    uses.map((use) => use.lotId),
  );
  const itemIds = [...new Set([...lots.values()].map((lot) => lot.itemId))];
  const items = await loadStockItems(executor, workspaceId, itemIds);
  const expiring = [...lots.values()].some((lot) => lot.expiresOn);
  const rules = expiring
    ? await loadItemLotRules(executor, workspaceId, itemIds)
    : new Map();
  const today = expiring
    ? (await todayAtSites(executor, workspaceId, [siteId])).get(siteId)
    : undefined;
  const problems: PostingProblem[] = [];
  for (const use of uses) {
    const lot = lots.get(use.lotId);
    if (!lot) {
      throw new HTTPException(400, { message: "Lot not found" });
    }
    const item = items.get(lot.itemId);
    const label = item ? stockItemLabel(item) : "";
    const values = { item: label, lot: lot.number };
    const target = { type: LOT_RECORD_TYPE, id: lot.id };
    if (lot.status !== "available") {
      const held = lot.status === "on_hold";
      problems.push({
        code: held ? "lot_on_hold" : "lot_rejected",
        severity: "block",
        message: `${label}, lot ${lot.number} is ${held ? "on hold" : "rejected"}.`,
        values,
        target,
      });
    }
    if (!lot.expiresOn || !today || !isExpired(lot.expiresOn, today)) continue;
    const policy = rules.get(lot.itemId)?.expiredPolicy ?? "block";
    const reason = use.overrideReason?.trim();
    if (policy === "block_with_reason" && reason) continue;
    problems.push({
      code:
        policy === "block_with_reason"
          ? "lot_expired_needs_reason"
          : "lot_expired",
      severity: policy === "warn" ? "warn" : "block",
      message: `${label}, lot ${lot.number} expired on ${lot.expiresOn}.${policy === "block_with_reason" ? " Give a reason to use it anyway." : ""}`,
      values: { ...values, expiresOn: lot.expiresOn },
      target,
    });
  }
  return problems;
}

/**
 * Lots to take `quantity` from, first expiry first, then oldest first; only
 * available stock in nettable bins. Adds up to less when there isn't enough.
 */
export async function suggestLots(
  executor: Executor,
  input: {
    workspaceId: string;
    itemId: string;
    siteId: string;
    binId?: string | null;
    quantity: string;
  },
): Promise<
  { lotId: string; number: string; binId: string | null; quantity: string }[]
> {
  const { workspaceId, itemId, siteId, binId } = input;
  const today = (await todayAtSites(executor, workspaceId, [siteId])).get(
    siteId,
  );
  const suggested: Awaited<ReturnType<typeof suggestLots>> = [];
  let rest = input.quantity;
  for (let offset = 0; ; offset += PER_QUERY) {
    const rows = await executor
      .select({
        lotId: lotTable.id,
        number: lotTable.number,
        binId: inventoryBalanceTable.binId,
        onHand: inventoryBalanceTable.onHand,
      })
      .from(inventoryBalanceTable)
      .innerJoin(lotTable, eq(lotTable.id, inventoryBalanceTable.lotId))
      .leftJoin(
        inventoryLocationTable,
        eq(inventoryLocationTable.registerItemId, inventoryBalanceTable.binId),
      )
      .where(
        and(
          eq(inventoryBalanceTable.workspaceId, workspaceId),
          eq(inventoryBalanceTable.itemId, itemId),
          eq(inventoryBalanceTable.siteId, siteId),
          gt(inventoryBalanceTable.onHand, "0"),
          binId === undefined
            ? sql`${inventoryLocationTable.nettable} is not false`
            : eq(inventoryBalanceTable.binKey, binId ?? ""),
          eq(lotTable.status, "available"),
          or(
            sql`${lotTable.expiresOn} is null`,
            sql`${lotTable.expiresOn} >= ${today}::date`,
          ),
        ),
      )
      .orderBy(
        sql`${lotTable.expiresOn} asc nulls last`,
        asc(lotTable.createdAt),
        asc(lotTable.number),
        asc(inventoryBalanceTable.binKey),
      )
      .limit(PER_QUERY)
      .offset(offset);
    for (const { onHand, ...row } of rows) {
      if (compareDecimal(rest, "0") <= 0) return suggested;
      const quantity =
        compareDecimal(onHand, rest) < 0
          ? addDecimal(onHand, "0")
          : addDecimal(rest, "0");
      suggested.push({ ...row, quantity });
      rest = addDecimal(rest, `-${quantity}`);
    }
    if (rows.length < PER_QUERY) return suggested;
  }
}

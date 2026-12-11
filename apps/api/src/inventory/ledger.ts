import { addDecimal, compareDecimal, multiplyDecimal } from "@margaya/apps";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  type InventoryEntryType,
  inventoryBalanceTable,
  inventoryLedgerTable,
  itemTable,
  type NegativeStockMode,
} from "../database/schema";
import { publishEvent } from "../events";
import {
  assertPreflight,
  type PostingContext,
  type PostingProblem,
} from "../utils/posting";
import {
  type Executor,
  loadBins,
  loadStockItems,
  loadStockSites,
  negativeStockModes,
  type StockBin,
  type StockItem,
  stockItemLabel,
} from "./catalog";
import { storageRuleProblems } from "./guard-rules";
import { STOCK_CHANGED_EVENT, type StockChangedEvent } from "./types";

// The only writer of the stock ledger and the balances.
//
// - Ledger rows are never changed or deleted. A correction or a void is a
//   new, opposite row that names the one it reverses.
// - Ledger rows and balances change in the caller's transaction, under locks
//   taken on the balance rows in one fixed order (item, site, bin), so two
//   postings never deadlock and never both use the last piece.
// - Checks run on the totals per item and bin after the whole posting, so
//   the order of the lines never matters.
// - Every problem is returned together (the caller's own included), through
//   warn-and-acknowledge: blocks 422, warnings 409 until acknowledged.

export type StockEntry = {
  itemId: string;
  siteId: string;
  /** Null: at the site, in no bin. */
  binId: string | null;
  /** Signed, in the item's own unit. Zero entries are skipped. */
  quantity: string;
  entryType: InventoryEntryType;
  documentId?: string | null;
  documentLineId?: string | null;
  countId?: string | null;
  reasonId?: string | null;
  comment?: string | null;
  reversesId?: string | null;
};

export type PostStockInput = {
  workspaceId: string;
  userId: string | null;
  /** YYYY-MM-DD: the day the movement counts for. */
  postingDate: string;
  entries: readonly StockEntry[];
  /**
   * What to do when a bin would go below zero. "site" follows the site's
   * own rule (shipments only); "refuse" always blocks (moves, scrap,
   * adjustments, counts, corrections and voids).
   */
  shortStock: "site" | "refuse";
  /** Skip storage rules: a void puts stock back where it came from. */
  skipStorageRules?: boolean;
  /** The caller's own problems (tolerances, dates), reported together. */
  problems?: readonly PostingProblem[];
  /** Checks that depend on what is on hand, run once the balances are locked. */
  whileLocked?: () => readonly PostingProblem[] | Promise<PostingProblem[]>;
  acknowledgedWarnings?: readonly string[];
};

export type PostStockResult = {
  entries: { id: string; itemId: string; binId: string | null }[];
  /** Record these in the document's history (acknowledgementChanges). */
  acknowledged: PostingProblem[];
};

const balanceKey = (itemId: string, siteId: string, binId: string | null) =>
  `${itemId}|${siteId}|${binId ?? ""}`;

export type StockDelta = {
  itemId: string;
  siteId: string;
  binId: string | null;
  quantity: string;
};

const byCodeUnits = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Net change per item, site and bin, in lock order. */
export function netDeltas(entries: readonly StockEntry[]): StockDelta[] {
  const totals = new Map<string, StockDelta>();
  for (const { itemId, siteId, binId, quantity } of entries) {
    const key = balanceKey(itemId, siteId, binId);
    const known = totals.get(key);
    if (known) known.quantity = addDecimal(known.quantity, quantity);
    else totals.set(key, { itemId, siteId, binId, quantity });
  }
  return [...totals.values()].sort(
    (a, b) =>
      byCodeUnits(a.itemId, b.itemId) ||
      byCodeUnits(a.siteId, b.siteId) ||
      byCodeUnits(a.binId ?? "", b.binId ?? ""),
  );
}

type Loaded = {
  items: Map<string, StockItem>;
  bins: Map<string, StockBin>;
};

/** Ids that are not this workspace's answer 400, never a hint they exist. */
async function loadReferences(
  executor: Executor,
  workspaceId: string,
  entries: readonly StockEntry[],
): Promise<Loaded> {
  const items = await loadStockItems(
    executor,
    workspaceId,
    entries.map((entry) => entry.itemId),
  );
  const bins = await loadBins(
    executor,
    workspaceId,
    entries.flatMap((entry) => entry.binId ?? []),
  );
  const sites = await loadStockSites(
    executor,
    workspaceId,
    entries.map((entry) => entry.siteId),
  );
  for (const entry of entries) {
    if (!items.has(entry.itemId)) {
      throw new HTTPException(400, { message: "Item not found" });
    }
    if (!sites.has(entry.siteId)) {
      throw new HTTPException(400, { message: "Site not found" });
    }
    if (!entry.binId) continue;
    const bin = bins.get(entry.binId);
    if (!bin) {
      throw new HTTPException(400, { message: "Stock location not found" });
    }
    // A void may reach a bin that moved to another site since: the stock
    // itself never moved, so the row it reverses decides.
    if (bin.siteId !== entry.siteId && !entry.reversesId) {
      throw new HTTPException(400, {
        message: `${bin.code} belongs to another site`,
      });
    }
  }
  return { items, bins };
}

/** Why an item can't be kept in stock today, or null. */
export function notStockedProblem(item: StockItem): PostingProblem | null {
  if (item.tracking === "quantity") return null;
  const label = stockItemLabel(item);
  const target = { type: "item", id: item.id };
  if (item.tracking === "none") {
    return {
      code: "item_not_stocked",
      severity: "block",
      message:
        item.kind === "service"
          ? `${label} is a service; services have no stock.`
          : `${label} is not kept in stock. Set its tracking to "Quantity only" first.`,
      values: { item: label },
      target,
    };
  }
  return {
    code: "item_needs_lots",
    severity: "block",
    message: `${label} is tracked by ${item.tracking}; that needs the Lots module.`,
    values: { item: label, tracking: item.tracking },
    target,
  };
}

async function problemsOf(
  executor: Executor,
  input: PostStockInput,
  deltas: readonly StockDelta[],
  onHand: ReadonlyMap<string, string>,
  { items, bins }: Loaded,
): Promise<PostingProblem[]> {
  const problems: PostingProblem[] = [];
  const reversing = input.entries.every((entry) => entry.reversesId);
  if (!reversing) {
    for (const item of items.values()) {
      const problem = notStockedProblem(item);
      if (problem) problems.push(problem);
    }
  }
  const incoming = deltas.filter(
    (delta) => compareDecimal(delta.quantity, "0") > 0,
  );
  for (const { binId } of incoming) {
    const bin = binId ? bins.get(binId) : null;
    if (bin && !bin.active && !reversing) {
      problems.push({
        code: "bin_inactive",
        severity: "block",
        message: `${bin.code} is turned off; it takes no new stock.`,
        values: { bin: bin.code },
        target: { type: "register_item", id: bin.id },
      });
    }
  }
  if (!input.skipStorageRules) {
    const placements = incoming.flatMap((delta) => {
      const item = items.get(delta.itemId);
      const bin = delta.binId ? (bins.get(delta.binId) ?? null) : null;
      return item ? [{ item, bin }] : [];
    });
    problems.push(
      ...(await storageRuleProblems(executor, input.workspaceId, placements)),
    );
  }

  const onHandOf = (delta: StockDelta) =>
    onHand.get(balanceKey(delta.itemId, delta.siteId, delta.binId)) ?? "0";
  const short = deltas.filter(
    (delta) =>
      compareDecimal(delta.quantity, "0") < 0 &&
      compareDecimal(addDecimal(onHandOf(delta), delta.quantity), "0") < 0,
  );
  if (short.length === 0) return problems;
  const modes: Map<string, NegativeStockMode> =
    input.shortStock === "site"
      ? await negativeStockModes(
          executor,
          input.workspaceId,
          short.map((delta) => delta.siteId),
        )
      : new Map();
  for (const delta of short) {
    const mode = modes.get(delta.siteId) ?? "block";
    const item = items.get(delta.itemId);
    if (mode === "allow" || !item) continue;
    const label = stockItemLabel(item);
    const bin = delta.binId ? (bins.get(delta.binId)?.code ?? null) : null;
    const now = onHandOf(delta);
    const needed = delta.quantity.replace(/^-/, "");
    problems.push({
      code: "negative_stock",
      severity: mode === "warn" ? "warn" : "block",
      message: `${label}${bin ? ` in ${bin}` : ""}: ${now} ${item.unitCode} on hand, ${needed} needed.`,
      values: { item: label, bin, onHand: now, needed, unit: item.unitCode },
      // One problem per item and place, so two short bins both show.
      target: {
        type: "stock",
        id: balanceKey(delta.itemId, delta.siteId, delta.binId),
      },
    });
  }
  return problems;
}

const KEYS_PER_QUERY = 1_000;

async function readOnHand(
  executor: Executor,
  deltas: readonly StockDelta[],
  lock: boolean,
): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  // Deltas are in lock order, so locking them batch by batch keeps it.
  for (let start = 0; start < deltas.length; start += KEYS_PER_QUERY) {
    const keys = deltas
      .slice(start, start + KEYS_PER_QUERY)
      .map(
        (delta) =>
          sql`(${delta.itemId}, ${delta.siteId}, ${delta.binId ?? ""})`,
      );
    const query = executor
      .select({
        itemId: inventoryBalanceTable.itemId,
        siteId: inventoryBalanceTable.siteId,
        binId: inventoryBalanceTable.binId,
        onHand: inventoryBalanceTable.onHand,
      })
      .from(inventoryBalanceTable)
      .where(
        sql`(${inventoryBalanceTable.itemId}, ${inventoryBalanceTable.siteId}, ${inventoryBalanceTable.binKey}) in (${sql.join(keys, sql`, `)})`,
      )
      // "C" order is the sort of netDeltas, whatever the database collation.
      .orderBy(
        sql`${inventoryBalanceTable.itemId} collate "C"`,
        sql`${inventoryBalanceTable.siteId} collate "C"`,
        sql`${inventoryBalanceTable.binKey} collate "C"`,
      );
    for (const row of lock ? await query.for("update") : await query) {
      found.set(
        balanceKey(row.itemId, row.siteId, row.binId),
        addDecimal(row.onHand, "0"),
      );
    }
  }
  return found;
}

const withoutZeros = (entries: readonly StockEntry[]) =>
  entries.filter((entry) => compareDecimal(entry.quantity, "0") !== 0);

/** The checks of a posting without writing: for a preview before posting. */
export async function checkStock(
  executor: Executor,
  input: PostStockInput,
): Promise<PostingProblem[]> {
  const entries = withoutZeros(input.entries);
  const loaded = await loadReferences(executor, input.workspaceId, entries);
  const deltas = netDeltas(entries);
  const onHand = await readOnHand(executor, deltas, false);
  const checked = { ...input, entries };
  return [
    ...(input.problems ?? []),
    ...(await problemsOf(executor, checked, deltas, onHand, loaded)),
  ];
}

const ROWS_PER_INSERT = 1_000;

/**
 * Keeps each item's unit and tracking still until the commit: an item edit
 * locks the row for update, then refuses the change once stock has moved.
 * Postings share the lock, so they never wait for each other here.
 */
async function lockItems(
  tx: PostingContext["tx"],
  workspaceId: string,
  entries: readonly StockEntry[],
) {
  const ids = [...new Set(entries.map((entry) => entry.itemId))];
  if (ids.length === 0) return;
  await tx
    .select({ id: itemTable.id })
    .from(itemTable)
    .where(
      and(eq(itemTable.workspaceId, workspaceId), inArray(itemTable.id, ids)),
    )
    .orderBy(itemTable.id)
    .for("key share");
}

/**
 * Writes the entries and moves the balances, inside the caller's safe
 * posting. Throws 422 or 409 with every problem before anything is written.
 * Publishes STOCK_CHANGED_EVENT after the commit.
 */
export async function postStock(
  { tx, afterCommit }: PostingContext,
  input: PostStockInput,
): Promise<PostStockResult> {
  const entries = withoutZeros(input.entries);
  await lockItems(tx, input.workspaceId, entries);
  const loaded = await loadReferences(tx, input.workspaceId, entries);
  const deltas = netDeltas(entries);
  for (let start = 0; start < deltas.length; start += ROWS_PER_INSERT) {
    await tx
      .insert(inventoryBalanceTable)
      .values(
        deltas.slice(start, start + ROWS_PER_INSERT).map((delta) => ({
          workspaceId: input.workspaceId,
          itemId: delta.itemId,
          siteId: delta.siteId,
          binId: delta.binId,
          binKey: delta.binId ?? "",
        })),
      )
      .onConflictDoNothing();
  }
  const onHand = await readOnHand(tx, deltas, true);
  const { acknowledged } = assertPreflight(
    [
      ...(input.problems ?? []),
      ...((await input.whileLocked?.()) ?? []),
      ...(await problemsOf(tx, { ...input, entries }, deltas, onHand, loaded)),
    ],
    input.acknowledgedWarnings ?? [],
  );
  const written: PostStockResult["entries"] = [];
  for (let start = 0; start < entries.length; start += ROWS_PER_INSERT) {
    const rows = await tx
      .insert(inventoryLedgerTable)
      .values(
        entries.slice(start, start + ROWS_PER_INSERT).map((entry) => ({
          workspaceId: input.workspaceId,
          postingDate: input.postingDate,
          itemId: entry.itemId,
          siteId: entry.siteId,
          binId: entry.binId,
          quantity: entry.quantity,
          entryType: entry.entryType,
          documentId: entry.documentId ?? null,
          documentLineId: entry.documentLineId ?? null,
          countId: entry.countId ?? null,
          reasonId: entry.reasonId ?? null,
          comment: entry.comment ?? null,
          reversesId: entry.reversesId ?? null,
          createdBy: input.userId,
        })),
      )
      .returning({
        id: inventoryLedgerTable.id,
        itemId: inventoryLedgerTable.itemId,
        binId: inventoryLedgerTable.binId,
      });
    written.push(...rows);
  }
  for (const delta of deltas) {
    if (compareDecimal(delta.quantity, "0") === 0) continue;
    await tx
      .update(inventoryBalanceTable)
      .set({
        onHand: sql`${inventoryBalanceTable.onHand} + ${delta.quantity}::numeric`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(inventoryBalanceTable.itemId, delta.itemId),
          eq(inventoryBalanceTable.siteId, delta.siteId),
          eq(inventoryBalanceTable.binKey, delta.binId ?? ""),
        ),
      );
  }
  if (entries.length > 0) {
    const changed: StockChangedEvent = {
      workspaceId: input.workspaceId,
      userId: input.userId,
      itemIds: [...new Set(deltas.map((delta) => delta.itemId))],
      siteIds: [...new Set(deltas.map((delta) => delta.siteId))],
      binIds: [...new Set(deltas.flatMap((delta) => delta.binId ?? []))],
    };
    afterCommit(() => publishEvent(STOCK_CHANGED_EVENT, changed));
  }
  return { entries: written, acknowledged };
}

export const ALREADY_REVERSED = "This movement was reversed already";

/** Which of the ledger rows have a reversal. */
export async function reversedIds(
  executor: Executor,
  ids: readonly string[],
): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await executor
    .select({ reversesId: inventoryLedgerTable.reversesId })
    .from(inventoryLedgerTable)
    .where(inArray(inventoryLedgerTable.reversesId, [...ids]));
  return new Set(rows.flatMap((row) => row.reversesId ?? []));
}

export type ReverseStockInput = Omit<
  PostStockInput,
  "entries" | "shortStock" | "skipStorageRules"
> & {
  source: { entryIds: string[] } | { documentId: string } | { countId: string };
  comment?: string | null;
};

/**
 * Posts the opposite of ledger rows: those named, or every row of a
 * document or count. Rows reversed already, and reversals themselves, are
 * refused when named and skipped for a whole document. A reversal keeps the
 * entry type with the opposite sign, and always refuses to take a bin below
 * zero: stock that was used since can't be taken back.
 */
export async function reverseStock(
  context: PostingContext,
  { source, comment, ...input }: ReverseStockInput,
): Promise<PostStockResult> {
  const { tx } = context;
  const named = "entryIds" in source;
  const rows = await tx
    .select()
    .from(inventoryLedgerTable)
    .where(
      and(
        eq(inventoryLedgerTable.workspaceId, input.workspaceId),
        "entryIds" in source
          ? inArray(inventoryLedgerTable.id, source.entryIds)
          : "documentId" in source
            ? eq(inventoryLedgerTable.documentId, source.documentId)
            : eq(inventoryLedgerTable.countId, source.countId),
        named ? undefined : isNull(inventoryLedgerTable.reversesId),
      ),
    )
    .orderBy(asc(inventoryLedgerTable.entryNumber))
    .for("update");
  if ("entryIds" in source && rows.length !== new Set(source.entryIds).size) {
    throw new HTTPException(404, { message: "Movement not found" });
  }
  const reversed = await reversedIds(
    tx,
    rows.map((row) => row.id),
  );
  if (
    named &&
    rows.some((row) => row.reversesId !== null || reversed.has(row.id))
  ) {
    throw new HTTPException(409, { message: ALREADY_REVERSED });
  }
  return postStock(context, {
    ...input,
    shortStock: "refuse",
    skipStorageRules: true,
    entries: rows
      .filter((row) => !reversed.has(row.id))
      .map((row) => ({
        itemId: row.itemId,
        siteId: row.siteId,
        binId: row.binId,
        quantity: multiplyDecimal(row.quantity, "-1"),
        entryType: row.entryType,
        documentId: row.documentId,
        documentLineId: row.documentLineId,
        countId: row.countId,
        reasonId: row.reasonId,
        comment: comment ?? null,
        reversesId: row.id,
      })),
  });
}

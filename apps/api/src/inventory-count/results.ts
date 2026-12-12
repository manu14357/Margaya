import {
  addDecimal,
  compareDecimal,
  decimalEquals,
  fitsQuantityColumn,
  multiplyDecimal,
  roundDecimal,
} from "@margaya/apps";
import { and, eq, gt, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  inventoryBalanceTable,
  inventoryCountLineTable,
  inventoryCountTable,
  inventoryLedgerTable,
  userTable,
} from "../database/schema";
import { loadBins, loadStockItems, type StockItem } from "../inventory/catalog";
import { notStockedProblem } from "../inventory/ledger";
import { STOCK_COUNT_RECORD_TYPE } from "../inventory/types";
import { isLotsAppOn } from "../lot/platform";
import { isCalendarDay } from "../lot/rules";
import {
  createLots,
  findLotsByNumber,
  isTracked,
  loadLots,
} from "../lot/service";
import { CodedError } from "../record-import/problems";
import { assertQuantityFitsUnit } from "../unit/service";
import {
  type PostingContext,
  type Transaction,
  withSafePosting,
} from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import type { StockViewer } from "./access";
import { announceCount } from "./announce";
import { type CountLineRow, type CountRow, getLine } from "./queries";
import { lockSiteForCounts, outOfScope, overlappingCounts } from "./scope";
import {
  ALREADY_COUNTED_CODE,
  COUNT_LINE_NOT_FOUND,
  COUNT_NOT_FOUND,
  COUNT_NOT_OPEN,
  LOT_UNKNOWN_CODE,
  MOVED_SINCE_COUNTED,
} from "./types";

// Entering results. A result is compared with what the books held at that
// moment, read under the balance's lock: a movement booked between the
// freeze and the count is in the books and on the shelf alike, so it is no
// difference. The counter is always the caller.
//
// Nothing here answers with what the books hold: refusals name the item and
// the bin, and lines leave through getLine, which hides it on blind counts.

/**
 * The count under a shared lock: people enter results side by side, while
 * confirming, reopening, posting or cancelling waits for them and then wins.
 */
export async function countForEntry(
  tx: Transaction,
  workspaceId: string,
  countId: string,
): Promise<CountRow> {
  const [row] = await tx
    .select()
    .from(inventoryCountTable)
    .where(
      and(
        eq(inventoryCountTable.id, countId),
        eq(inventoryCountTable.workspaceId, workspaceId),
      ),
    )
    .for("share");
  if (!row) throw new HTTPException(404, { message: COUNT_NOT_FOUND });
  if (row.status !== "counting") {
    throw new HTTPException(409, { message: COUNT_NOT_OPEN });
  }
  return row;
}

/**
 * What the books held at `at` (now when null). The balance is locked, so no
 * posting is halfway through; movements after `at` are taken off again.
 */
export async function expectedAt(
  tx: Transaction,
  place: { itemId: string; siteId: string; binKey: string; lotKey: string },
  at: Date | null,
): Promise<string> {
  const [balance] = await tx
    .select({ onHand: inventoryBalanceTable.onHand })
    .from(inventoryBalanceTable)
    .where(
      and(
        eq(inventoryBalanceTable.itemId, place.itemId),
        eq(inventoryBalanceTable.siteId, place.siteId),
        eq(inventoryBalanceTable.binKey, place.binKey),
        eq(inventoryBalanceTable.lotKey, place.lotKey),
      ),
    )
    .for("share");
  const now = addDecimal(balance?.onHand ?? "0", "0");
  if (!at) return now;
  const [later] = await tx
    .select({
      total: sql<string>`coalesce(sum(${inventoryLedgerTable.quantity}), 0)`,
    })
    .from(inventoryLedgerTable)
    .where(
      and(
        eq(inventoryLedgerTable.itemId, place.itemId),
        eq(inventoryLedgerTable.siteId, place.siteId),
        sql`coalesce(${inventoryLedgerTable.binId}, '') = ${place.binKey}`,
        sql`coalesce(${inventoryLedgerTable.lotId}, '') = ${place.lotKey}`,
        gt(inventoryLedgerTable.createdAt, at),
      ),
    );
  return addDecimal(now, multiplyDecimal(later?.total ?? "0", "-1"));
}

/** A result in the item's own unit: 400 for too many decimals or digits. */
export function checkedResult(quantity: string, item: StockItem): string {
  assertQuantityFitsUnit(quantity, {
    code: item.unitCode,
    decimals: item.unitDecimals,
  });
  const value = roundDecimal(quantity);
  if (!fitsQuantityColumn(value)) {
    throw new CodedError("too_large", {}, "The quantity is too large");
  }
  if (item.tracking === "serial" && compareDecimal(value, "1") > 0) {
    throw new CodedError("serial_one_or_none");
  }
  return value;
}

async function alreadyCounted(line: CountLineRow): Promise<HTTPException> {
  const [by] = line.countedBy
    ? await db
        .select({ id: userTable.id, name: userTable.name })
        .from(userTable)
        .where(eq(userTable.id, line.countedBy))
        .limit(1)
    : [];
  const message = "This was counted already";
  return new HTTPException(409, {
    message,
    res: new Response(
      JSON.stringify({
        code: ALREADY_COUNTED_CODE,
        message,
        countedQuantity:
          line.countedQuantity === null
            ? null
            : addDecimal(line.countedQuantity, "0"),
        countedBy: by ?? null,
        countedAt: line.countedAt?.toISOString() ?? null,
      }),
      { status: 409, headers: { "Content-Type": "application/json" } },
    ),
  });
}

async function lockLineAt(
  tx: Transaction,
  countId: string,
  itemId: string,
  binKey: string,
  lotKey: string,
) {
  const [line] = await tx
    .select()
    .from(inventoryCountLineTable)
    .where(
      and(
        eq(inventoryCountLineTable.countId, countId),
        eq(inventoryCountLineTable.itemId, itemId),
        eq(inventoryCountLineTable.binKey, binKey),
        eq(inventoryCountLineTable.lotKey, lotKey),
      ),
    )
    .for("update");
  return line ?? null;
}

export type CountedLot = {
  lotId?: string | null;
  lotNumber?: string | null;
  /** The number is not in the books: add it, with the date on its label. */
  newLot?: boolean;
  expiresOn?: string | null;
};

/**
 * Which lot was counted; null for an item without lots. A number nobody
 * knows is refused first, so a typing mistake does not become a lot: 409
 * with code LOT_UNKNOWN until the caller says it is a new one.
 */
async function countedLot(
  context: PostingContext,
  count: CountRow,
  item: StockItem,
  named: CountedLot,
  userId: string,
): Promise<string | null> {
  const { tx } = context;
  const number = named.lotNumber?.trim();
  if (!isTracked(item)) {
    if (!named.lotId && !number) return null;
    throw new HTTPException(400, {
      message: `${item.number} is not tracked by batch or serial number`,
    });
  }
  if (!(await isLotsAppOn(count.workspaceId))) {
    throw new HTTPException(409, {
      message: `${item.number} is tracked by ${item.tracking}. Turn the Lots app on to count it.`,
    });
  }
  const bad = (message: string) => new HTTPException(400, { message });
  if (named.lotId) {
    const lot = (await loadLots(tx, count.workspaceId, [named.lotId])).get(
      named.lotId,
    );
    if (lot?.itemId !== item.id) throw bad("Lot not found");
    return lot.id;
  }
  if (!number) {
    throw bad(
      item.tracking === "serial"
        ? "Name the serial number you counted"
        : "Name the batch you counted",
    );
  }
  const known = (await findLotsByNumber(tx, item.id, [number])).get(
    number.toLowerCase(),
  );
  if (known) return known.id;
  if (!named.newLot) {
    const message = `${item.number} has no lot ${number}`;
    throw new HTTPException(409, {
      message,
      res: new Response(
        JSON.stringify({ code: LOT_UNKNOWN_CODE, message, lotNumber: number }),
        { status: 409, headers: { "Content-Type": "application/json" } },
      ),
    });
  }
  if (named.expiresOn && !isCalendarDay(named.expiresOn)) {
    throw bad("expiresOn: not a day");
  }
  // Only what is on the label is known here; the rest is filled in later.
  const [created] = await createLots(context, {
    workspaceId: count.workspaceId,
    userId,
    itemId: item.id,
    lots: [{ number, expiresOn: named.expiresOn }],
    madeOn: await workspaceToday(count.workspaceId, tx),
    fromExisting: true,
  });
  if (!created) throw new Error("createLots returned nothing");
  return created.id;
}

async function countedItem(
  tx: Transaction,
  workspaceId: string,
  itemId: string,
): Promise<StockItem> {
  const item = (await loadStockItems(tx, workspaceId, [itemId])).get(itemId);
  if (!item) throw new HTTPException(400, { message: "Item not found" });
  return item;
}

/**
 * The line for an item found where the freeze did not expect it. Refused
 * for a place outside the count, an item not kept in stock, a bin turned
 * off, and a place another open count lists already.
 */
export async function addFoundLine(
  tx: Transaction,
  count: CountRow,
  item: StockItem,
  binId: string | null,
  lotId: string | null,
): Promise<{ line: CountLineRow; added: boolean }> {
  const problem = notStockedProblem(item);
  if (problem) {
    throw new CodedError(
      "not_kept_in_stock",
      { item: item.number },
      problem.message,
    );
  }
  const bin = binId
    ? (await loadBins(tx, count.workspaceId, [binId])).get(binId)
    : null;
  if (binId && !bin) {
    throw new HTTPException(400, { message: "Stock location not found" });
  }
  if (bin && bin.siteId !== count.siteId) {
    throw new CodedError("location_other_site", { location: bin.code });
  }
  if (bin && !bin.active) {
    throw new CodedError("location_off", { location: bin.code });
  }
  const outside = await outOfScope(
    tx,
    count.workspaceId,
    count.scope,
    item,
    bin ?? null,
  );
  if (outside) throw outside;
  await lockSiteForCounts(tx, count.siteId);
  const binKey = bin?.id ?? "";
  const other = await overlappingCounts(tx, {
    siteId: count.siteId,
    countId: count.id,
    places: [{ itemId: item.id, binKey }],
  });
  if (other.numbers.length > 0) {
    throw new CodedError(
      "on_other_count",
      {
        item: `${item.number}${bin ? ` (${bin.code})` : ""}`,
        counts: other.numbers.join(", "),
      },
      `${item.number}${bin ? ` in ${bin.code}` : ""} is on count ${other.numbers.join(", ")} already`,
      409,
    );
  }
  const inserted = await tx
    .insert(inventoryCountLineTable)
    .values({
      workspaceId: count.workspaceId,
      countId: count.id,
      itemId: item.id,
      binId: bin?.id ?? null,
      binKey,
      lotId,
      lotKey: lotId ?? "",
      found: true,
    })
    .onConflictDoNothing()
    .returning({ id: inventoryCountLineTable.id });
  const line = await lockLineAt(tx, count.id, item.id, binKey, lotId ?? "");
  if (!line) throw new HTTPException(409, { message: COUNT_NOT_OPEN });
  return { line, added: inserted.length > 0 };
}

export async function recordEntry(input: {
  workspaceId: string;
  countId: string;
  userId: string;
  viewer: StockViewer;
  itemId: string;
  binId: string | null;
  lot?: CountedLot;
  quantity: string;
  mode: "first" | "add" | "replace";
  note?: string | null;
  idempotencyKey?: string;
}) {
  const { workspaceId, countId, userId } = input;
  const { result } = await withSafePosting(
    {
      workspaceId,
      userId,
      scope: "inventory.count_entry",
      recordType: STOCK_COUNT_RECORD_TYPE,
      recordId: countId,
      idempotencyKey: input.idempotencyKey,
      lock: (tx) => countForEntry(tx, workspaceId, countId),
      notFoundMessage: COUNT_NOT_FOUND,
    },
    async (count, context) => {
      const { tx, afterCommit } = context;
      const item = await countedItem(tx, workspaceId, input.itemId);
      const typed = checkedResult(input.quantity, item);
      const binKey = input.binId ?? "";
      const lotId = await countedLot(
        context,
        count,
        item,
        input.lot ?? {},
        userId,
      );
      const lotKey = lotId ?? "";
      const known = await lockLineAt(tx, countId, item.id, binKey, lotKey);
      const { line, added } = known
        ? { line: known, added: false }
        : await addFoundLine(tx, count, item, input.binId, lotId);
      if (line.countedQuantity !== null && input.mode === "first") {
        throw await alreadyCounted(line);
      }
      const expected = await expectedAt(
        tx,
        { itemId: item.id, siteId: count.siteId, binKey, lotKey },
        null,
      );
      // The sum would mix two moments: stock counted before a movement and
      // stock counted after it, against one figure from the books.
      if (
        input.mode === "add" &&
        line.countedQuantity !== null &&
        line.expectedQuantity !== null &&
        !decimalEquals(line.expectedQuantity, expected)
      ) {
        throw new HTTPException(409, { message: MOVED_SINCE_COUNTED });
      }
      const counted =
        input.mode === "add" && line.countedQuantity !== null
          ? checkedResult(addDecimal(line.countedQuantity, typed), item)
          : typed;
      await tx
        .update(inventoryCountLineTable)
        .set({
          countedQuantity: counted,
          expectedQuantity: expected,
          countedBy: userId,
          countedAt: new Date(),
          ...(input.note === undefined ? {} : { note: input.note || null }),
        })
        .where(eq(inventoryCountLineTable.id, line.id));
      afterCommit(() => announceCount(workspaceId, countId));
      return { lineId: line.id, added };
    },
  );
  const count = await countRow(workspaceId, countId);
  return {
    line: await getLine(db, count, result.lineId, input.viewer),
    added: result.added,
  };
}

async function countRow(workspaceId: string, countId: string) {
  const [row] = await db
    .select()
    .from(inventoryCountTable)
    .where(
      and(
        eq(inventoryCountTable.id, countId),
        eq(inventoryCountTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  if (!row) throw new HTTPException(404, { message: COUNT_NOT_FOUND });
  return row;
}

async function lockLine(tx: Transaction, countId: string, lineId: string) {
  const [line] = await tx
    .select()
    .from(inventoryCountLineTable)
    .where(
      and(
        eq(inventoryCountLineTable.id, lineId),
        eq(inventoryCountLineTable.countId, countId),
      ),
    )
    .for("update");
  if (!line) throw new HTTPException(404, { message: COUNT_LINE_NOT_FOUND });
  return line;
}

const sameResult = (a: string | null, b: string | null) =>
  a === null || b === null ? a === b : decimalEquals(a, b);

/** Edits one line of the list: a result, null to clear it, or the note. */
export async function updateLine(input: {
  workspaceId: string;
  countId: string;
  lineId: string;
  userId: string;
  viewer: StockViewer;
  quantity?: string | null;
  previous?: string | null;
  note?: string | null;
}) {
  const { workspaceId, countId, lineId } = input;
  const count = await db.transaction(async (tx) => {
    const row = await countForEntry(tx, workspaceId, countId);
    const line = await lockLine(tx, countId, lineId);
    if (
      input.previous !== undefined &&
      !sameResult(line.countedQuantity, input.previous)
    ) {
      throw await alreadyCounted(line);
    }
    const note = input.note === undefined ? {} : { note: input.note || null };
    if (input.quantity === undefined) {
      if (input.note !== undefined) {
        await tx
          .update(inventoryCountLineTable)
          .set(note)
          .where(eq(inventoryCountLineTable.id, lineId));
      }
      return row;
    }
    const result =
      input.quantity === null
        ? {
            countedQuantity: null,
            expectedQuantity: null,
            countedBy: null,
            countedAt: null,
          }
        : {
            countedQuantity: checkedResult(
              input.quantity,
              await countedItem(tx, workspaceId, line.itemId),
            ),
            expectedQuantity: await expectedAt(
              tx,
              {
                itemId: line.itemId,
                siteId: row.siteId,
                binKey: line.binKey,
                lotKey: line.lotKey,
              },
              null,
            ),
            countedBy: input.userId,
            countedAt: new Date(),
          };
    await tx
      .update(inventoryCountLineTable)
      .set({ ...result, ...note })
      .where(eq(inventoryCountLineTable.id, lineId));
    return row;
  });
  announceCount(workspaceId, countId);
  return getLine(db, count, lineId, input.viewer);
}

/** Takes a found line off again; frozen lines stay. */
export async function removeFoundLine(input: {
  workspaceId: string;
  countId: string;
  lineId: string;
}) {
  await db.transaction(async (tx) => {
    await countForEntry(tx, input.workspaceId, input.countId);
    const line = await lockLine(tx, input.countId, input.lineId);
    if (!line.found) {
      throw new HTTPException(409, {
        message:
          "Only an item added while counting can be removed. Clear the result instead.",
      });
    }
    await tx
      .delete(inventoryCountLineTable)
      .where(eq(inventoryCountLineTable.id, line.id));
  });
  announceCount(input.workspaceId, input.countId);
}

/** Whether a result changes anything: used by the import's dry run. */
export const isSameResult = (current: string | null, next: string): boolean =>
  current !== null && compareDecimal(current, next) === 0;

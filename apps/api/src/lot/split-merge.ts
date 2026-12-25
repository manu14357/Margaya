import {
  addDecimal,
  compareDecimal,
  fitsQuantityColumn,
  roundDecimal,
} from "@margaya/apps";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  inventoryBalanceTable,
  lotHoldTable,
  lotLinkTable,
  lotTable,
} from "../database/schema";
import { loadStockItems, stockItemLabel } from "../inventory/catalog";
import { postStock } from "../inventory/ledger";
import { recordEvent, recordEvents } from "../record-event";
import { assertNotTooLarge, assertQuantityFitsUnit } from "../unit/service";
import {
  acknowledgementChanges,
  type PostingContext,
  type PostingProblem,
} from "../utils/posting";
import { todayInTimezone } from "../utils/timezone";
import { type LotCall, onLot } from "./edit";
import { holdLots, lockLots, rejectLots } from "./holds";
import { publishLotsChange } from "./platform";
import { todayAtSites } from "./rules";
import { createLots, type LotRow } from "./service";
import { LOT_RECORD_TYPE } from "./types";

// Taking part of a batch as a lot of its own, and putting batches together.
// The stock stays where it is and changes its number: one lot_out and one
// lot_in per place. A serial number is one piece, so it is never split or
// merged. The link keeps both lots in every trace.

const bad = (message: string) => new HTTPException(400, { message });
const conflict = (message: string) => new HTTPException(409, { message });

function assertBatch(lot: Pick<LotRow, "kind" | "number">) {
  if (lot.kind !== "batch") {
    throw bad(`${lot.number} is a serial number: one piece, never split`);
  }
}

async function balancesOf(tx: PostingContext["tx"], lotIds: string[]) {
  return tx
    .select({
      lotId: inventoryBalanceTable.lotId,
      siteId: inventoryBalanceTable.siteId,
      binId: inventoryBalanceTable.binId,
      onHand: inventoryBalanceTable.onHand,
    })
    .from(inventoryBalanceTable)
    .where(
      and(
        inArray(inventoryBalanceTable.lotId, lotIds),
        sql`${inventoryBalanceTable.onHand} <> 0`,
      ),
    );
}

const dayAt = async (
  tx: PostingContext["tx"],
  workspaceId: string,
  siteId: string,
) =>
  (await todayAtSites(tx, workspaceId, [siteId])).get(siteId) ??
  todayInTimezone("UTC");

export type SplitInput = LotCall & {
  idempotencyKey?: string | null;
  siteId: string;
  binId: string | null;
  /** In the item's own unit. */
  quantity: string;
  /** Left out: the next number of the sequence. */
  number?: string | null;
};

/**
 * Takes part of a batch in one place as a new lot. It keeps the dates, the
 * properties and where it came from, and everything that holds or rejects
 * the batch holds the new lot too.
 */
export function splitLot(
  call: SplitInput,
): Promise<{ lotId: string; number: string }> {
  return onLot(call, "lots.lot_split", async (lot, context) => {
    const { tx } = context;
    const { workspaceId, userId } = call;
    assertBatch(lot);
    const quantity = call.quantity;
    assertNotTooLarge(quantity);
    if (!fitsQuantityColumn(quantity) || compareDecimal(quantity, "0") <= 0) {
      throw bad("quantity: a number above zero");
    }
    const item = (await loadStockItems(tx, workspaceId, [lot.itemId])).get(
      lot.itemId,
    );
    if (!item) throw bad("Item not found");
    assertQuantityFitsUnit(quantity, {
      code: item.unitCode,
      decimals: item.unitDecimals,
    });
    const total = (await balancesOf(tx, [lot.id])).reduce(
      (sum, row) => addDecimal(sum, row.onHand),
      "0",
    );
    if (compareDecimal(quantity, total) === 0) {
      throw conflict(
        "That is the whole lot. Change its number instead of splitting it.",
      );
    }
    const today = await dayAt(tx, workspaceId, call.siteId);
    const [child] = await createLots(context, {
      workspaceId,
      userId,
      itemId: lot.itemId,
      lots: [
        {
          number: call.number,
          expiresOn: lot.expiresOn,
          manufacturedOn: lot.manufacturedOn,
          supplierLot: lot.supplierLot,
          properties: lot.properties,
        },
      ],
      madeOn: today,
      supplierName: lot.supplierName,
      fromExisting: true,
    });
    if (!child) throw new Error("createLots gave no lot back");
    const place = {
      itemId: lot.itemId,
      siteId: call.siteId,
      binId: call.binId,
    };
    const moved = roundDecimal(quantity);
    await postStock(context, {
      workspaceId,
      userId,
      postingDate: today,
      shortStock: "refuse",
      // It is in this place already, whatever the rules say now.
      skipStorageRules: true,
      entries: [
        {
          ...place,
          lotId: lot.id,
          quantity: `-${moved}`,
          entryType: "lot_out",
          comment: child.number,
        },
        {
          ...place,
          lotId: child.id,
          quantity: moved,
          entryType: "lot_in",
          comment: lot.number,
        },
      ],
    });
    await tx.insert(lotLinkTable).values({
      workspaceId,
      parentLotId: lot.id,
      childLotId: child.id,
      kind: "split",
      quantity: moved,
      createdBy: userId,
    });
    const holds = await tx
      .select()
      .from(lotHoldTable)
      .where(
        and(eq(lotHoldTable.lotId, lot.id), isNull(lotHoldTable.releasedAt)),
      );
    for (const hold of holds) {
      await holdLots(context, {
        workspaceId,
        userId,
        lotIds: [child.id],
        source: hold.source,
        sourceId: hold.sourceId,
        reason: hold.reason,
      });
    }
    if (lot.status === "rejected") {
      await rejectLots(context, {
        workspaceId,
        userId,
        lotIds: [child.id],
        reason: `Split from ${lot.number}`,
      });
    }
    const amount = `${moved} ${item.unitCode}`;
    await recordEvents(tx, [
      {
        workspaceId,
        recordType: LOT_RECORD_TYPE,
        recordId: lot.id,
        action: "split",
        actorId: userId,
        changes: { lot: child.number, quantity: amount },
      },
      {
        workspaceId,
        recordType: LOT_RECORD_TYPE,
        recordId: child.id,
        action: "split_from",
        actorId: userId,
        changes: { lot: lot.number, quantity: amount },
      },
    ]);
    return { lotId: child.id, number: child.number };
  });
}

export const MAX_MERGE = 50;

/**
 * Puts other batches of the same item into this one, wherever they are. The
 * merged lot keeps its number, takes the earliest expiry date, and keeps
 * only what all of them agree on; both are warnings to accept first.
 */
export function mergeLots(
  call: LotCall & {
    idempotencyKey?: string | null;
    lotIds: string[];
    acknowledgedWarnings?: readonly string[];
  },
): Promise<void> {
  return onLot(call, "lots.lot_merge", async (first, context) => {
    const { tx } = context;
    const { workspaceId, userId } = call;
    const otherIds = [...new Set(call.lotIds)].filter((id) => id !== first.id);
    if (otherIds.length === 0) throw bad("lotIds: choose another lot");
    // The target is locked already; a posting that took one of the others
    // first makes the database stop one of the two, which is tried again.
    await lockLots(tx, workspaceId, otherIds);
    const others = await tx
      .select()
      .from(lotTable)
      .where(inArray(lotTable.id, otherIds));
    for (const lot of [first, ...others]) {
      assertBatch(lot);
      if (lot.itemId !== first.itemId) {
        throw bad(`${lot.number} is a lot of another item`);
      }
      if (lot.status !== "available") {
        throw conflict(
          `${lot.number} is ${lot.status === "on_hold" ? "on hold" : "rejected"}. Only available lots are merged.`,
        );
      }
    }
    const stock = await balancesOf(tx, otherIds);
    const total = new Map<string, string>();
    for (const row of stock) {
      const id = row.lotId ?? "";
      total.set(id, addDecimal(total.get(id) ?? "0", row.onHand));
    }
    const empty = others.find((lot) => !total.has(lot.id));
    if (empty) throw conflict(`${empty.number} has no stock to merge`);
    const item = (await loadStockItems(tx, workspaceId, [first.itemId])).get(
      first.itemId,
    );
    if (!item) throw bad("Item not found");

    const all = [first, ...others];
    const expiresOn =
      all
        .flatMap((lot) => lot.expiresOn ?? [])
        .sort()
        .at(0) ?? null;
    const same = <T>(read: (lot: LotRow) => T): T | null => {
      const value = read(first);
      return all.every(
        (lot) => JSON.stringify(read(lot)) === JSON.stringify(value),
      )
        ? value
        : null;
    };
    const properties = Object.fromEntries(
      Object.entries(first.properties).filter(([id, value]) =>
        all.every((lot) => lot.properties[id] === value),
      ),
    );
    const merged = {
      expiresOn,
      manufacturedOn: same((lot) => lot.manufacturedOn),
      supplierLot: same((lot) => lot.supplierLot),
      supplierName: same((lot) => lot.supplierName),
      properties,
    };
    const problems: PostingProblem[] = [];
    const label = stockItemLabel(item);
    if (all.some((lot) => lot.expiresOn !== expiresOn)) {
      problems.push({
        code: "merge_earliest_expiry",
        severity: "warn",
        message: `The lots expire on different days. ${first.number} gets the earliest, ${expiresOn}.`,
        values: { item: label, lot: first.number, expiresOn },
      });
    }
    const lost =
      all.some(
        (lot) =>
          Object.keys(lot.properties).length !== Object.keys(properties).length,
      ) ||
      (["manufacturedOn", "supplierLot", "supplierName"] as const).some(
        (field) => merged[field] === null && all.some((lot) => lot[field]),
      );
    if (lost) {
      problems.push({
        code: "merge_details_differ",
        severity: "warn",
        message:
          "The lots differ in their details. Only what they all share is kept.",
        values: { lot: first.number },
      });
    }
    const siteId = stock[0]?.siteId ?? "";
    const { acknowledged } = await postStock(context, {
      workspaceId,
      userId,
      postingDate: await dayAt(tx, workspaceId, siteId),
      shortStock: "refuse",
      skipStorageRules: true,
      problems,
      acknowledgedWarnings: call.acknowledgedWarnings,
      entries: stock.flatMap((row) => {
        const from = others.find((lot) => lot.id === row.lotId);
        const quantity = roundDecimal(row.onHand);
        const place = {
          itemId: first.itemId,
          siteId: row.siteId,
          binId: row.binId,
        };
        return [
          {
            ...place,
            lotId: row.lotId,
            quantity: `-${quantity}`,
            entryType: "lot_out" as const,
            comment: first.number,
          },
          {
            ...place,
            lotId: first.id,
            quantity,
            entryType: "lot_in" as const,
            comment: from?.number ?? null,
          },
        ];
      }),
    });
    await tx
      .update(lotTable)
      .set({
        ...merged,
        ...(merged.expiresOn === first.expiresOn
          ? {}
          : { expiryNoticeOn: null }),
        updatedAt: new Date(),
      })
      .where(eq(lotTable.id, first.id));
    await tx.insert(lotLinkTable).values(
      others.map((lot) => ({
        workspaceId,
        parentLotId: lot.id,
        childLotId: first.id,
        kind: "merge" as const,
        quantity: total.get(lot.id) ?? "0",
        createdBy: userId,
      })),
    );
    if (acknowledged.length > 0) {
      await recordEvent(tx, {
        workspaceId,
        recordType: LOT_RECORD_TYPE,
        recordId: first.id,
        action: "warnings_acknowledged",
        actorId: userId,
        changes: acknowledgementChanges(acknowledged),
      });
    }
    await recordEvents(tx, [
      {
        workspaceId,
        recordType: LOT_RECORD_TYPE,
        recordId: first.id,
        action: "merged",
        actorId: userId,
        changes: {
          lots: others.map((lot) => lot.number).join(", "),
          ...(merged.expiresOn === first.expiresOn
            ? {}
            : { expiresOn: { from: first.expiresOn, to: merged.expiresOn } }),
        },
      },
      ...others.map((lot) => ({
        workspaceId,
        recordType: LOT_RECORD_TYPE,
        recordId: lot.id,
        action: "merged_into",
        actorId: userId,
        changes: {
          lot: first.number,
          quantity: `${total.get(lot.id)} ${item.unitCode}`,
        },
      })),
    ]);
    context.afterCommit(() =>
      publishLotsChange({ workspaceId, lotIds: all.map((lot) => lot.id) }),
    );
  });
}

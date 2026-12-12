import { addDecimal, compareDecimal } from "@margaya/apps";
import { and, eq, inArray, sql } from "drizzle-orm";
import db from "../database";
import {
  inventoryBalanceTable,
  inventoryLedgerTable,
  inventoryLocationTable,
  lotTable,
} from "../database/schema";
import { workspaceToday } from "../utils/timezone";
import type { Executor } from "./catalog";

// Reading stock. Two figures, never mixed up: "on hand" is everything
// physically there; "available" leaves out bins marked not available
// (quarantine, inspection), lots on hold or rejected, and lots past their
// expiry date (P4-5). Stock in no bin is available. Expired stock is shown
// apart as "expired": a policy may still let a person use it, with a
// reason, but nothing counts on it. "Today" is the workspace's.

export const onHandSum = sql<string>`coalesce(sum(${inventoryBalanceTable.onHand}), 0)`;
/** Whether a lot is past its last good day, the expiry date itself. */
export const isExpiredOn = (today: string) =>
  sql<boolean>`(${lotTable.expiresOn} is not null and ${lotTable.expiresOn} < ${today}::date)`;
/**
 * Whether a balance row is available on `today`. Needs left joins of
 * inventory_location on the balance's bin_id and of inventory_lot on its
 * lot_id.
 */
export const isAvailableOn = (today: string) =>
  sql<boolean>`(${inventoryLocationTable.nettable} is not false and coalesce(${lotTable.status}, 'available') = 'available' and not coalesce(${isExpiredOn(today)}, false))`;
/** Needs the joins of `isAvailableOn`. */
export const availableSumOn = (today: string) =>
  sql<string>`coalesce(sum(${inventoryBalanceTable.onHand}) filter (where ${isAvailableOn(today)}), 0)`;
/**
 * Stock in expired lots that would be available otherwise: not on hold, not
 * rejected, not in a bin kept out. Needs the joins of `isAvailableOn`.
 */
export const expiredSumOn = (today: string) =>
  sql<string>`coalesce(sum(${inventoryBalanceTable.onHand}) filter (where ${inventoryLocationTable.nettable} is not false and coalesce(${lotTable.status}, 'available') = 'available' and ${isExpiredOn(today)}), 0)`;

export type StockLevel = {
  itemId: string;
  siteId: string;
  onHand: string;
  available: string;
  /** Left out of available because its lots are past their expiry date. */
  expired: string;
};

/** Levels per item and site; pairs that never had stock are missing. */
export async function stockLevels(
  executor: Executor,
  input: { workspaceId: string; itemIds: readonly string[]; siteId?: string },
): Promise<StockLevel[]> {
  if (input.itemIds.length === 0) return [];
  const today = await workspaceToday(input.workspaceId, executor);
  const rows = await executor
    .select({
      itemId: inventoryBalanceTable.itemId,
      siteId: inventoryBalanceTable.siteId,
      onHand: onHandSum,
      available: availableSumOn(today),
      expired: expiredSumOn(today),
    })
    .from(inventoryBalanceTable)
    .leftJoin(
      inventoryLocationTable,
      eq(inventoryLocationTable.registerItemId, inventoryBalanceTable.binId),
    )
    .leftJoin(lotTable, eq(lotTable.id, inventoryBalanceTable.lotId))
    .where(
      and(
        eq(inventoryBalanceTable.workspaceId, input.workspaceId),
        inArray(inventoryBalanceTable.itemId, [...input.itemIds]),
        input.siteId
          ? eq(inventoryBalanceTable.siteId, input.siteId)
          : undefined,
      ),
    )
    .groupBy(inventoryBalanceTable.itemId, inventoryBalanceTable.siteId);
  return rows.map((row) => ({
    ...row,
    onHand: addDecimal(row.onHand, "0"),
    available: addDecimal(row.available, "0"),
    expired: addDecimal(row.expired, "0"),
  }));
}

/**
 * Compares every balance with the sum of its ledger rows and repairs those
 * that differ, one at a time under the row's lock. Returns how many it
 * repaired; anything above zero is a bug worth a look, so it is logged.
 */
export async function repairBalances(): Promise<number> {
  const ledger = db
    .select({
      itemId: inventoryLedgerTable.itemId,
      siteId: inventoryLedgerTable.siteId,
      binKey: sql<string>`coalesce(${inventoryLedgerTable.binId}, '')`.as(
        // Not "bin_key": the balance has that column too.
        "ledger_bin_key",
      ),
      lotKey: sql<string>`coalesce(${inventoryLedgerTable.lotId}, '')`.as(
        "ledger_lot_key",
      ),
      total: sql<string>`sum(${inventoryLedgerTable.quantity})`.as(
        "ledger_total",
      ),
    })
    .from(inventoryLedgerTable)
    .groupBy(
      inventoryLedgerTable.itemId,
      inventoryLedgerTable.siteId,
      sql`coalesce(${inventoryLedgerTable.binId}, '')`,
      sql`coalesce(${inventoryLedgerTable.lotId}, '')`,
    )
    .as("ledger_sum");
  const different = await db
    .select({ id: inventoryBalanceTable.id })
    .from(inventoryBalanceTable)
    .leftJoin(
      ledger,
      and(
        eq(ledger.itemId, inventoryBalanceTable.itemId),
        eq(ledger.siteId, inventoryBalanceTable.siteId),
        eq(ledger.binKey, inventoryBalanceTable.binKey),
        eq(ledger.lotKey, inventoryBalanceTable.lotKey),
      ),
    )
    .where(sql`${inventoryBalanceTable.onHand} <> coalesce(${ledger.total}, 0)`)
    .limit(1_000);
  let repaired = 0;
  for (const { id } of different) {
    await db.transaction(async (tx) => {
      const [balance] = await tx
        .select()
        .from(inventoryBalanceTable)
        .where(eq(inventoryBalanceTable.id, id))
        .for("update");
      if (!balance) return;
      const [sum] = await tx
        .select({
          total: sql<string>`coalesce(sum(${inventoryLedgerTable.quantity}), 0)`,
        })
        .from(inventoryLedgerTable)
        .where(
          and(
            eq(inventoryLedgerTable.itemId, balance.itemId),
            eq(inventoryLedgerTable.siteId, balance.siteId),
            sql`coalesce(${inventoryLedgerTable.binId}, '') = ${balance.binKey}`,
            sql`coalesce(${inventoryLedgerTable.lotId}, '') = ${balance.lotKey}`,
          ),
        );
      const total = addDecimal(sum?.total ?? "0", "0");
      // Read again under the lock: a posting may have settled it meanwhile.
      if (compareDecimal(total, balance.onHand) === 0) return;
      await tx
        .update(inventoryBalanceTable)
        .set({ onHand: total, updatedAt: new Date() })
        .where(eq(inventoryBalanceTable.id, id));
      repaired += 1;
    });
  }
  if (repaired > 0) {
    console.error(`Stock check: ${repaired} balances did not match the ledger`);
  }
  return repaired;
}

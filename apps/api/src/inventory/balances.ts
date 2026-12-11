import { addDecimal, compareDecimal } from "@margaya/apps";
import { and, eq, inArray, sql } from "drizzle-orm";
import db from "../database";
import {
  inventoryBalanceTable,
  inventoryLedgerTable,
  inventoryLocationTable,
} from "../database/schema";
import type { Executor } from "./catalog";

// Reading stock. Two figures, never mixed up: "on hand" is everything
// physically there; "available" leaves out bins marked not available
// (quarantine, inspection). Stock in no bin is available.

export const onHandSum = sql<string>`coalesce(sum(${inventoryBalanceTable.onHand}), 0)`;
/** Needs a left join of inventory_location on the balance's bin_id. */
export const availableSum = sql<string>`coalesce(sum(${inventoryBalanceTable.onHand}) filter (where ${inventoryLocationTable.nettable} is not false), 0)`;

export type StockLevel = {
  itemId: string;
  siteId: string;
  onHand: string;
  available: string;
};

/** Levels per item and site; pairs that never had stock are missing. */
export async function stockLevels(
  executor: Executor,
  input: { workspaceId: string; itemIds: readonly string[]; siteId?: string },
): Promise<StockLevel[]> {
  if (input.itemIds.length === 0) return [];
  const rows = await executor
    .select({
      itemId: inventoryBalanceTable.itemId,
      siteId: inventoryBalanceTable.siteId,
      onHand: onHandSum,
      available: availableSum,
    })
    .from(inventoryBalanceTable)
    .leftJoin(
      inventoryLocationTable,
      eq(inventoryLocationTable.registerItemId, inventoryBalanceTable.binId),
    )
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
      total: sql<string>`sum(${inventoryLedgerTable.quantity})`.as(
        "ledger_total",
      ),
    })
    .from(inventoryLedgerTable)
    .groupBy(
      inventoryLedgerTable.itemId,
      inventoryLedgerTable.siteId,
      sql`coalesce(${inventoryLedgerTable.binId}, '')`,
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

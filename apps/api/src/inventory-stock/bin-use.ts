import { and, eq, ne, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  inventoryBalanceTable,
  inventoryCountLineTable,
  inventoryDocumentLineTable,
  inventoryKanbanTable,
  inventoryLocationTable,
  registerItemTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";

// What keeps a bin from being deleted, and what the asset register may not
// do to a location that is also a bin. Imported by the register itself, so
// this file imports nothing from it.

export const BIN_USES = ["stock", "history", "cards", "children"] as const;
export type BinUse = (typeof BIN_USES)[number];

const MESSAGES: Record<BinUse, string> = {
  stock: "This location holds stock. Move or adjust the stock first.",
  history:
    "Stock history names this location, so it can't be deleted. Turn it off instead.",
  cards: "Kanban cards use this location. Change or delete the cards first.",
  children: "Other locations or assets are inside this one. Move them first.",
};

export function binUseError(use: BinUse) {
  return new HTTPException(409, { message: MESSAGES[use] });
}

/**
 * The first reason the bin must stay, or null. Balance rows are never
 * removed, so a balance row alone proves there were movements.
 */
export async function binUse(
  executor: Executor,
  binId: string,
): Promise<BinUse | null> {
  const [held] = await executor
    .select({ id: inventoryBalanceTable.id })
    .from(inventoryBalanceTable)
    .where(
      and(
        eq(inventoryBalanceTable.binId, binId),
        ne(inventoryBalanceTable.onHand, "0"),
      ),
    )
    .limit(1);
  if (held) return "stock";
  const found = await executor.execute<{
    history: boolean;
    cards: boolean;
    children: boolean;
  }>(sql`
    select
      exists (select 1 from ${inventoryBalanceTable} where bin_id = ${binId})
      or exists (select 1 from ${inventoryDocumentLineTable} where from_bin_id = ${binId} or to_bin_id = ${binId})
      or exists (select 1 from ${inventoryCountLineTable} where bin_id = ${binId}) as history,
      exists (select 1 from ${inventoryKanbanTable} where bin_id = ${binId} or from_bin_id = ${binId}) as cards,
      exists (select 1 from ${registerItemTable} where parent_id = ${binId}) as children`);
  const row = found.rows[0];
  if (row?.history) return "history";
  if (row?.cards) return "cards";
  return row?.children ? "children" : null;
}

async function binOf(itemId: string) {
  const [bin] = await db
    .select({
      siteId: inventoryLocationTable.siteId,
      nettable: inventoryLocationTable.nettable,
    })
    .from(inventoryLocationTable)
    .where(eq(inventoryLocationTable.registerItemId, itemId))
    .limit(1);
  return bin ?? null;
}

/** For the register's delete: a bin in use stays, with a plain reason. */
export async function assertRegisterDeleteKeepsStock(itemId: string) {
  if (!(await binOf(itemId))) return;
  const use = await binUse(db, itemId);
  // The register moves what is inside a deleted place to the top level.
  if (use && use !== "children") throw binUseError(use);
}

/**
 * For the register's edit: a bin stays a location, inside a place of its own
 * site, and a place kept out of available stock keeps what is inside it out
 * as well.
 */
export async function assertRegisterEditKeepsBin(
  itemId: string,
  change: { kind?: string; parentId?: string | null },
) {
  if (change.kind === undefined && change.parentId === undefined) return;
  const bin = await binOf(itemId);
  if (!bin) return;
  if (change.kind === "asset") {
    throw new HTTPException(409, {
      message:
        "This is a stock location. Remove it from Inventory before making it an asset.",
    });
  }
  const parent = change.parentId ? await binOf(change.parentId) : null;
  if (!parent) return;
  if (parent.siteId !== bin.siteId) {
    throw new HTTPException(409, {
      message: "The chosen location belongs to another site",
    });
  }
  if (!parent.nettable && bin.nettable) {
    throw new HTTPException(409, {
      message:
        "The chosen location is kept out of available stock. Move this one on its Inventory page.",
    });
  }
}

/**
 * The same rules for the register's CSV import, checked on what it wrote,
 * inside its transaction: one broken bin and nothing is imported.
 */
export async function assertRegisterImportKeepsBins(
  executor: Executor,
  workspaceId: string,
) {
  const found = await executor.execute<{ code: string; problem: string }>(sql`
    select place.code,
      case
        when place.kind <> 'location' then 'it holds stock, so it must stay a location'
        when parent.site_id <> bin.site_id then 'its new parent belongs to another site'
        else 'its new parent is kept out of available stock'
      end as problem
    from inventory_location bin
    join register_item place on place.id = bin.register_item_id
    left join inventory_location parent on parent.register_item_id = place.parent_id
    where bin.workspace_id = ${workspaceId}
      and (place.kind <> 'location'
        or parent.site_id <> bin.site_id
        or (bin.nettable and not parent.nettable))
    limit 1`);
  const [wrong] = found.rows;
  if (wrong) {
    throw new HTTPException(409, {
      message: `${wrong.code} is a stock location: ${wrong.problem}. Nothing was imported.`,
    });
  }
}

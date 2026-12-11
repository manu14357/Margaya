import { addDecimal } from "@margaya/apps";
import {
  and,
  asc,
  eq,
  ilike,
  inArray,
  ne,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import db from "../database";
import {
  inventoryBalanceTable,
  inventoryLocationTable,
  itemTable,
  registerItemTable,
  unitTable,
} from "../database/schema";
import { stockLevels } from "../inventory/balances";
import { escapeLike } from "./cursor";
import { binPathSql } from "./locations";
import { MAX_OPTIONS } from "./types";

// What the item and bin pickers offer: a short list narrowed by typing, or
// the labels of ids a form already holds.

/**
 * An item that can be in stock: kept in stock, active and current. An
 * older revision shows while it still has stock, so what is left of it can
 * be moved, shipped or scrapped.
 */
export function stockableItem(): SQL {
  return and(
    ne(itemTable.tracking, "none"),
    or(
      and(eq(itemTable.isCurrentRevision, true), eq(itemTable.active, true)),
      sql`exists (select 1 from ${inventoryBalanceTable} where ${inventoryBalanceTable.itemId} = ${itemTable.id} and ${inventoryBalanceTable.onHand} <> 0)`,
    ),
  ) as SQL;
}

export function itemTextMatch(text: string | undefined): SQL | undefined {
  const q = text?.trim();
  if (!q) return undefined;
  const pattern = `%${escapeLike(q)}%`;
  return or(
    ilike(itemTable.number, pattern),
    ilike(itemTable.name, pattern),
    ilike(itemTable.externalRef, pattern),
  );
}

export async function itemOptions(input: {
  workspaceId: string;
  q?: string;
  siteId?: string;
  ids?: string[];
}) {
  const rows = await db
    .select({
      id: itemTable.id,
      number: itemTable.number,
      revision: itemTable.revision,
      name: itemTable.name,
      tracking: itemTable.tracking,
      unitId: unitTable.id,
      unitCode: unitTable.code,
      unitDecimals: unitTable.decimals,
    })
    .from(itemTable)
    .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
    .where(
      and(
        eq(itemTable.workspaceId, input.workspaceId),
        input.ids
          ? inArray(itemTable.id, input.ids)
          : and(stockableItem(), itemTextMatch(input.q)),
      ),
    )
    .orderBy(
      asc(sql`lower(${itemTable.number})`),
      asc(itemTable.kind),
      asc(itemTable.revision),
      asc(itemTable.id),
    )
    .limit(input.ids ? input.ids.length : MAX_OPTIONS);
  const levels = await stockLevels(db, {
    workspaceId: input.workspaceId,
    itemIds: rows.map((row) => row.id),
    siteId: input.siteId,
  });
  const totals = new Map<string, { onHand: string; available: string }>();
  for (const level of levels) {
    const known = totals.get(level.itemId);
    totals.set(level.itemId, {
      onHand: addDecimal(known?.onHand ?? "0", level.onHand),
      available: addDecimal(known?.available ?? "0", level.available),
    });
  }
  return {
    items: rows.map((row) => ({
      id: row.id,
      number: row.number,
      revision: row.revision,
      name: row.name,
      tracking: row.tracking,
      unit: {
        id: row.unitId,
        code: row.unitCode,
        decimals: row.unitDecimals,
      },
      onHand: totals.get(row.id)?.onHand ?? "0",
      available: totals.get(row.id)?.available ?? "0",
    })),
  };
}

/**
 * Bins of a site, the ones holding `itemId` first; a bin that is turned off
 * shows only while it holds some. `ids` names chosen bins in any state.
 */
export async function binOptions(input: {
  workspaceId: string;
  siteId?: string;
  itemId?: string;
  q?: string;
  ids?: string[];
}) {
  const held = sql<string | null>`(
    select sum(on_hand) from inventory_balance
    where item_id = ${input.itemId ?? ""}
      and site_id = ${inventoryLocationTable.siteId}
      and bin_key = ${inventoryLocationTable.registerItemId}
  )`;
  const q = input.q?.trim();
  const pattern = q ? `%${escapeLike(q)}%` : null;
  const rows = await db
    .select({
      id: registerItemTable.id,
      code: registerItemTable.code,
      name: registerItemTable.name,
      path: binPathSql,
      siteId: inventoryLocationTable.siteId,
      nettable: inventoryLocationTable.nettable,
      active: inventoryLocationTable.active,
      storageTypes: inventoryLocationTable.storageTypes,
      onHand: held,
    })
    .from(inventoryLocationTable)
    .innerJoin(
      registerItemTable,
      eq(registerItemTable.id, inventoryLocationTable.registerItemId),
    )
    .where(
      and(
        eq(inventoryLocationTable.workspaceId, input.workspaceId),
        input.ids
          ? inArray(inventoryLocationTable.registerItemId, input.ids)
          : and(
              input.siteId
                ? eq(inventoryLocationTable.siteId, input.siteId)
                : undefined,
              input.itemId
                ? or(
                    eq(inventoryLocationTable.active, true),
                    sql`coalesce(${held}, 0) <> 0`,
                  )
                : eq(inventoryLocationTable.active, true),
              pattern
                ? or(
                    ilike(registerItemTable.code, pattern),
                    ilike(registerItemTable.name, pattern),
                  )
                : undefined,
            ),
      ),
    )
    .orderBy(
      ...(input.itemId ? [sql`coalesce(${held}, 0) desc`] : []),
      asc(sql`lower(${registerItemTable.code})`),
    )
    .limit(input.ids ? input.ids.length : MAX_OPTIONS);
  return {
    bins: rows.map((row) => ({
      ...row,
      onHand: row.onHand === null ? null : addDecimal(String(row.onHand), "0"),
    })),
  };
}

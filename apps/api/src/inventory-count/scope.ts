import { and, eq, gt, inArray, ne, type SQL, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  type InventoryCountScope,
  inventoryBalanceTable,
  inventoryCountLineTable,
  inventoryCountTable,
  itemCategoryTable,
  itemTable,
  siteTable,
} from "../database/schema";
import {
  type Executor,
  loadBins,
  loadStockItems,
  loadStockSites,
  type StockBin,
  type StockItem,
} from "../inventory/catalog";
import { CodedError } from "../record-import/problems";
import type { Transaction } from "../utils/posting";
import { OPEN_COUNT_STATUSES } from "./types";

// What a count covers, and the rule that keeps two counts apart: while a
// count is open, no other one lists the same item in the same place. Each
// posts the difference it found, so the same shortage counted twice would be
// taken out of stock twice.

const unique = (ids: readonly string[] | undefined) => [...new Set(ids ?? [])];

export async function checkedScope(
  executor: Executor,
  workspaceId: string,
  siteId: string,
  input: Partial<InventoryCountScope> | undefined,
): Promise<InventoryCountScope> {
  const scope: InventoryCountScope = {
    binIds: unique(input?.binIds),
    itemIds: unique(input?.itemIds),
    categoryIds: unique(input?.categoryIds),
    includeZero: input?.includeZero ?? false,
  };
  const bins = await loadBins(executor, workspaceId, scope.binIds);
  for (const id of scope.binIds) {
    const bin = bins.get(id);
    if (!bin) {
      throw new HTTPException(400, { message: "Stock location not found" });
    }
    if (bin.siteId !== siteId) {
      throw new HTTPException(400, {
        message: `${bin.code} belongs to another site`,
      });
    }
  }
  const items = await loadStockItems(executor, workspaceId, scope.itemIds);
  if (items.size !== scope.itemIds.length) {
    throw new HTTPException(400, { message: "Item not found" });
  }
  if (scope.categoryIds.length > 0) {
    const rows = await executor
      .select({ id: itemCategoryTable.id })
      .from(itemCategoryTable)
      .where(
        and(
          eq(itemCategoryTable.workspaceId, workspaceId),
          inArray(itemCategoryTable.id, scope.categoryIds),
        ),
      );
    if (rows.length !== scope.categoryIds.length) {
      throw new HTTPException(400, { message: "Category not found" });
    }
  }
  return scope;
}

/** An open site of the workspace: 400 for one that is gone or archived. */
export async function checkedSite(
  executor: Executor,
  workspaceId: string,
  siteId: string,
) {
  const site = (await loadStockSites(executor, workspaceId, [siteId])).get(
    siteId,
  );
  if (!site) throw new HTTPException(400, { message: "Site not found" });
  if (site.archived) {
    throw new HTTPException(400, { message: `${site.code} is archived` });
  }
  return site;
}

/** The scope's bins with everything below them; null: every bin. */
export async function scopeBinIds(
  executor: Executor,
  workspaceId: string,
  scope: InventoryCountScope,
): Promise<Set<string> | null> {
  if (scope.binIds.length === 0) return null;
  const roots = sql.join(
    scope.binIds.map((id) => sql`${id}`),
    sql`, `,
  );
  // "union" (not "union all") ends a loop in the tree.
  const result = await executor.execute<{ id: string }>(sql`
    with recursive tree(id) as (
      select id from register_item
      where workspace_id = ${workspaceId} and id in (${roots})
      union
      select child.id from register_item child
      join tree on child.parent_id = tree.id
      where child.workspace_id = ${workspaceId}
    )
    select id from tree`);
  return new Set(result.rows.map((row) => row.id));
}

/** Why an item in a bin is not part of the count, or null. */
export async function outOfScope(
  executor: Executor,
  workspaceId: string,
  scope: InventoryCountScope,
  item: StockItem,
  bin: StockBin | null,
): Promise<CodedError | null> {
  const bins = await scopeBinIds(executor, workspaceId, scope);
  return scopeRefusal(scope, bins, item, bin?.id ?? null, bin?.code ?? "");
}

/** The same with the scope's bins already loaded (scopeBinIds). */
export function scopeRefusal(
  scope: InventoryCountScope,
  bins: ReadonlySet<string> | null,
  item: Pick<StockItem, "id" | "number" | "categoryId">,
  binId: string | null,
  binCode: string,
): CodedError | null {
  if (bins && (!binId || !bins.has(binId))) {
    return binId
      ? new CodedError("not_in_count", { name: binCode })
      : new CodedError("location_needed");
  }
  const limited = scope.itemIds.length > 0 || scope.categoryIds.length > 0;
  if (
    limited &&
    !scope.itemIds.includes(item.id) &&
    !(item.categoryId && scope.categoryIds.includes(item.categoryId))
  ) {
    return new CodedError("not_in_count", { name: item.number });
  }
  return null;
}

export type SnapshotRow = {
  itemId: string;
  binId: string | null;
  binKey: string;
  lotId: string | null;
  onHand: string;
};

function balanceConditions(
  workspaceId: string,
  siteId: string,
  scope: InventoryCountScope,
  bins: ReadonlySet<string> | null,
): SQL | undefined {
  const byItem = scope.itemIds.length > 0;
  const byCategory = scope.categoryIds.length > 0;
  const items = byItem ? inArray(itemTable.id, scope.itemIds) : undefined;
  const categories = byCategory
    ? inArray(itemTable.categoryId, scope.categoryIds)
    : undefined;
  return and(
    eq(inventoryBalanceTable.workspaceId, workspaceId),
    eq(inventoryBalanceTable.siteId, siteId),
    scope.includeZero ? undefined : ne(inventoryBalanceTable.onHand, "0"),
    bins ? inArray(inventoryBalanceTable.binKey, [...bins]) : undefined,
    items && categories ? sql`(${items} or ${categories})` : undefined,
    items && !categories ? items : undefined,
    categories && !items ? categories : undefined,
  );
}

/** On hand in the scope, read in one statement: one moment for every line. */
export async function readSnapshot(
  tx: Transaction,
  workspaceId: string,
  siteId: string,
  scope: InventoryCountScope,
  limit: number,
): Promise<SnapshotRow[]> {
  const bins = await scopeBinIds(tx, workspaceId, scope);
  return tx
    .select({
      itemId: inventoryBalanceTable.itemId,
      binId: inventoryBalanceTable.binId,
      binKey: inventoryBalanceTable.binKey,
      lotId: inventoryBalanceTable.lotId,
      onHand: inventoryBalanceTable.onHand,
    })
    .from(inventoryBalanceTable)
    .innerJoin(itemTable, eq(itemTable.id, inventoryBalanceTable.itemId))
    .where(balanceConditions(workspaceId, siteId, scope, bins))
    .limit(limit);
}

/**
 * Serialises everything that adds lines to a count of the site (a freeze, a
 * found item), so two of them can't both miss the other's lines. "no key
 * update" leaves other rows free to reference the site meanwhile.
 */
export async function lockSiteForCounts(tx: Transaction, siteId: string) {
  await tx
    .select({ id: siteTable.id })
    .from(siteTable)
    .where(eq(siteTable.id, siteId))
    .for("no key update");
}

const PAIRS_PER_QUERY = 1_000;

/**
 * Open counts (other than `countId`) that list any of the places. A place is
 * an item in a bin, whatever its lots: one found there belongs to the count
 * that covers the bin.
 */
export async function overlappingCounts(
  tx: Transaction,
  input: {
    siteId: string;
    countId: string;
    places: readonly { itemId: string; binKey: string }[];
  },
): Promise<{ numbers: string[]; places: number }> {
  const numbers = new Set<string>();
  let places = 0;
  for (let at = 0; at < input.places.length; at += PAIRS_PER_QUERY) {
    const pairs = input.places
      .slice(at, at + PAIRS_PER_QUERY)
      .map((place) => sql`(${place.itemId}, ${place.binKey})`);
    const rows = await tx
      .select({
        number: inventoryCountTable.number,
        places: sql<number>`count(distinct (${inventoryCountLineTable.itemId}, ${inventoryCountLineTable.binKey}))::int`,
      })
      .from(inventoryCountLineTable)
      .innerJoin(
        inventoryCountTable,
        eq(inventoryCountTable.id, inventoryCountLineTable.countId),
      )
      .where(
        and(
          eq(inventoryCountTable.siteId, input.siteId),
          inArray(inventoryCountTable.status, [...OPEN_COUNT_STATUSES]),
          ne(inventoryCountTable.id, input.countId),
          sql`(${inventoryCountLineTable.itemId}, ${inventoryCountLineTable.binKey}) in (${sql.join(pairs, sql`, `)})`,
        ),
      )
      .groupBy(inventoryCountTable.number)
      .having(gt(sql`count(*)`, 0));
    for (const row of rows) {
      numbers.add(row.number);
      places += row.places;
    }
  }
  return { numbers: [...numbers].sort(), places };
}

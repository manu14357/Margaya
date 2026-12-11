import { addDecimal } from "@margaya/apps";
import {
  and,
  asc,
  desc,
  eq,
  ilike,
  inArray,
  ne,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  inventoryBalanceTable,
  inventoryCountLineTable,
  inventoryCountTable,
  inventoryLocationTable,
  itemTable,
  lotTable,
  registerItemTable,
  siteTable,
  unitTable,
} from "../database/schema";
import { withoutStock } from "../inventory/hidden-stock";
import { normalizeScanCode, workspacePathOf } from "../scan/resolve";
import { escapeLikePattern } from "../search/like-pattern";
import type { StockViewer } from "./access";
import { scopeBinIds } from "./scope";
import { OPEN_COUNT_STATUSES } from "./types";

// What the floor Scan page reads: what a code is, what a bin holds and where
// an item is. Small and separate from the office lists on purpose: these are
// the only stock reads a shared device may make (shared-device/scope.ts).
//
// Quantities are left out without stock:read, and for places an open blind
// count covers unless the caller may post it: otherwise a counter would only
// have to look up the bin they are counting.

const MAX_MATCHES = 8;
const MAX_CONTENTS = 100;

const binSelection = {
  id: registerItemTable.id,
  code: registerItemTable.code,
  name: registerItemTable.name,
  siteId: siteTable.id,
  siteName: siteTable.name,
  active: inventoryLocationTable.active,
  nettable: inventoryLocationTable.nettable,
};

function bins(where: SQL | undefined, limit: number) {
  return db
    .select(binSelection)
    .from(inventoryLocationTable)
    .innerJoin(
      registerItemTable,
      eq(registerItemTable.id, inventoryLocationTable.registerItemId),
    )
    .innerJoin(siteTable, eq(siteTable.id, inventoryLocationTable.siteId))
    .where(where)
    .orderBy(asc(registerItemTable.code))
    .limit(limit);
}
type BinRecord = Awaited<ReturnType<typeof bins>>[number];
const binView = ({ siteId, siteName, ...bin }: BinRecord) => ({
  ...bin,
  site: { id: siteId, name: siteName },
});

const itemSelection = {
  id: itemTable.id,
  number: itemTable.number,
  revision: itemTable.revision,
  name: itemTable.name,
  unit: unitTable.code,
  decimals: unitTable.decimals,
  tracking: itemTable.tracking,
};

function items(where: SQL | undefined, limit: number) {
  return db
    .select(itemSelection)
    .from(itemTable)
    .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
    .where(where)
    .orderBy(
      desc(sql`(${itemTable.tracking} <> 'none')`),
      desc(itemTable.isCurrentRevision),
      asc(itemTable.number),
      asc(itemTable.revision),
    )
    .limit(limit);
}
type ItemRecord = Awaited<ReturnType<typeof items>>[number];
const itemView = (item: ItemRecord) => ({
  ...item,
  stocked: item.tracking !== "none",
});

const lotSelection = {
  id: lotTable.id,
  number: lotTable.number,
  status: lotTable.status,
  expiresOn: lotTable.expiresOn,
};

/** Lots of any item; the same number may be on two. */
async function lots(where: SQL | undefined) {
  const rows = await db
    .select({ ...lotSelection, item: itemSelection })
    .from(lotTable)
    .innerJoin(itemTable, eq(itemTable.id, lotTable.itemId))
    .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
    .where(where)
    .orderBy(asc(lotTable.number), asc(itemTable.number))
    .limit(MAX_MATCHES);
  return rows.map((row) => ({ ...row, item: itemView(row.item) }));
}

const FIRST_EXPIRY = sql`${lotTable.expiresOn} asc nulls last`;

const inWorkspace = {
  bin: (workspaceId: string) =>
    eq(inventoryLocationTable.workspaceId, workspaceId),
  item: (workspaceId: string) => eq(itemTable.workspaceId, workspaceId),
};

/** The bin, item or lot a label's link names, or null for another page. */
function linkTarget(
  path: string,
): { kind: "bin" | "item" | "lot"; id: string } | null {
  // A label may name a tab of the page too (?tab=); the record is the same.
  const [page = ""] = path.split("?");
  const bin = /^(?:assets|inventory\/locations)\/([^/]+)$/.exec(page);
  if (bin?.[1]) return { kind: "bin", id: bin[1] };
  const lot = /^lots\/lot\/([^/]+)$/.exec(page);
  if (lot?.[1]) return { kind: "lot", id: lot[1] };
  const item = /^items\/item\/([^/]+)$/.exec(page);
  return item?.[1] ? { kind: "item", id: item[1] } : null;
}

// Revisions still in stock can be scanned too, not only the current one.
const heldSomewhere = sql`exists (select 1 from ${inventoryBalanceTable} where ${inventoryBalanceTable.itemId} = ${itemTable.id} and ${inventoryBalanceTable.onHand} <> 0)`;

export async function scanFloorCode(input: {
  workspaceId: string;
  code: string;
  allowedOrigins: readonly string[];
}) {
  const { workspaceId } = input;
  const none = { exact: false, bins: [], items: [], lots: [] };
  const code = normalizeScanCode(input.code);
  if (!code) return none;
  const path = workspacePathOf(code, workspaceId, input.allowedOrigins);
  if (path !== null) {
    const target = linkTarget(path);
    if (!target) return none;
    const foundBins =
      target.kind === "bin"
        ? await bins(
            and(
              inWorkspace.bin(workspaceId),
              eq(registerItemTable.id, target.id),
            ),
            1,
          )
        : [];
    const foundItems =
      target.kind === "item"
        ? await items(
            and(inWorkspace.item(workspaceId), eq(itemTable.id, target.id)),
            1,
          )
        : [];
    const foundLots =
      target.kind === "lot"
        ? await lots(
            and(
              eq(lotTable.workspaceId, workspaceId),
              eq(lotTable.id, target.id),
            ),
          )
        : [];
    return {
      exact: foundBins.length + foundItems.length + foundLots.length > 0,
      bins: foundBins.map(binView),
      items: foundItems.map(itemView),
      lots: foundLots,
    };
  }
  const [exactBins, exactItems, exactLots] = await Promise.all([
    bins(
      and(
        inWorkspace.bin(workspaceId),
        sql`lower(${registerItemTable.code}) = lower(${code})`,
      ),
      MAX_MATCHES,
    ),
    items(
      and(
        inWorkspace.item(workspaceId),
        or(
          and(
            sql`lower(${itemTable.number}) = lower(${code})`,
            or(eq(itemTable.isCurrentRevision, true), heldSomewhere),
          ),
          sql`lower(${itemTable.number} || ' ' || ${itemTable.revision}) = lower(${code})`,
        ),
      ),
      MAX_MATCHES,
    ),
    lots(
      and(
        eq(lotTable.workspaceId, workspaceId),
        sql`lower(${lotTable.number}) = lower(${code})`,
      ),
    ),
  ]);
  if (exactBins.length + exactItems.length + exactLots.length > 0) {
    return {
      exact: true,
      bins: exactBins.map(binView),
      items: exactItems.map(itemView),
      lots: exactLots,
    };
  }
  const pattern = `%${escapeLikePattern(code)}%`;
  const [nearBins, nearItems, nearLots] = await Promise.all([
    bins(
      and(
        inWorkspace.bin(workspaceId),
        eq(inventoryLocationTable.active, true),
        or(
          ilike(registerItemTable.code, pattern),
          ilike(registerItemTable.name, pattern),
        ),
      ),
      MAX_MATCHES,
    ),
    items(
      and(
        inWorkspace.item(workspaceId),
        ne(itemTable.tracking, "none"),
        or(eq(itemTable.isCurrentRevision, true), heldSomewhere),
        or(ilike(itemTable.number, pattern), ilike(itemTable.name, pattern)),
      ),
      MAX_MATCHES,
    ),
    lots(
      and(
        eq(lotTable.workspaceId, workspaceId),
        ilike(lotTable.number, pattern),
      ),
    ),
  ]);
  return {
    exact: false,
    bins: nearBins.map(binView),
    items: nearItems.map(itemView),
    lots: nearLots,
  };
}

export const placeKey = (itemId: string, siteId: string, binKey: string) =>
  `${itemId}|${siteId}|${binKey}`;

/**
 * Tells which places to keep quiet about: those on the list of an open blind
 * count, and any other place inside its area (stock that arrived since).
 */
export async function hiddenPlaces(
  workspaceId: string,
  viewer: StockViewer,
  places: readonly {
    itemId: string;
    categoryId: string | null;
    siteId: string;
    binKey: string;
  }[],
): Promise<Set<string>> {
  const hidden = new Set<string>();
  if (viewer.adjust || places.length === 0) return hidden;
  const counts = await db
    .select({
      id: inventoryCountTable.id,
      siteId: inventoryCountTable.siteId,
      scope: inventoryCountTable.scope,
    })
    .from(inventoryCountTable)
    .where(
      and(
        eq(inventoryCountTable.workspaceId, workspaceId),
        eq(inventoryCountTable.blind, true),
        inArray(inventoryCountTable.status, [...OPEN_COUNT_STATUSES]),
        inArray(inventoryCountTable.siteId, [
          ...new Set(places.map((place) => place.siteId)),
        ]),
      ),
    );
  if (counts.length === 0) return hidden;
  for (const count of counts) {
    const { itemIds, categoryIds } = count.scope;
    const binIds = await scopeBinIds(db, workspaceId, count.scope);
    for (const place of places) {
      if (place.siteId !== count.siteId) continue;
      if (binIds && !binIds.has(place.binKey)) continue;
      const named = itemIds.length > 0 || categoryIds.length > 0;
      if (
        named &&
        !itemIds.includes(place.itemId) &&
        !(place.categoryId && categoryIds.includes(place.categoryId))
      ) {
        continue;
      }
      hidden.add(placeKey(place.itemId, place.siteId, place.binKey));
    }
  }
  const listed = await db
    .select({
      itemId: inventoryCountLineTable.itemId,
      binKey: inventoryCountLineTable.binKey,
      siteId: inventoryCountTable.siteId,
    })
    .from(inventoryCountLineTable)
    .innerJoin(
      inventoryCountTable,
      eq(inventoryCountTable.id, inventoryCountLineTable.countId),
    )
    .where(
      and(
        inArray(
          inventoryCountLineTable.countId,
          counts.map((count) => count.id),
        ),
        inArray(inventoryCountLineTable.itemId, [
          ...new Set(places.map((place) => place.itemId)),
        ]),
      ),
    );
  for (const line of listed) {
    hidden.add(placeKey(line.itemId, line.siteId, line.binKey));
  }
  return hidden;
}

/**
 * A move the checks refused, worded for someone who may not know the number:
 * asking to move too much out of a bin would otherwise answer with what the
 * bin holds to people without stock:read, and to anyone while a blind count
 * covers it.
 */
export async function refusedMove(
  workspaceId: string,
  viewer: StockViewer,
  move: { itemId: string; siteId: string; fromBinId: string | null },
  error: unknown,
): Promise<unknown> {
  if (viewer.read && viewer.adjust) return error;
  const refusal = await withoutStock(error);
  if (!refusal) return error;
  if (viewer.read) {
    const [item] = await db
      .select({ categoryId: itemTable.categoryId })
      .from(itemTable)
      .where(and(inWorkspace.item(workspaceId), eq(itemTable.id, move.itemId)));
    const place = {
      itemId: move.itemId,
      categoryId: item?.categoryId ?? null,
      siteId: move.siteId,
      binKey: move.fromBinId ?? "",
    };
    const hidden = await hiddenPlaces(workspaceId, viewer, [place]);
    if (hidden.size === 0) return error;
  }
  return refusal;
}

export async function floorBin(
  workspaceId: string,
  binId: string,
  viewer: StockViewer,
) {
  const [bin] = await bins(
    and(inWorkspace.bin(workspaceId), eq(registerItemTable.id, binId)),
    1,
  );
  if (!bin) {
    throw new HTTPException(404, { message: "Stock location not found" });
  }
  const rows = await db
    .select({
      item: itemSelection,
      categoryId: itemTable.categoryId,
      siteId: inventoryBalanceTable.siteId,
      lot: lotSelection,
      onHand: inventoryBalanceTable.onHand,
    })
    .from(inventoryBalanceTable)
    .innerJoin(itemTable, eq(itemTable.id, inventoryBalanceTable.itemId))
    .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
    .leftJoin(lotTable, eq(lotTable.id, inventoryBalanceTable.lotId))
    .where(
      and(
        eq(inventoryBalanceTable.workspaceId, workspaceId),
        eq(inventoryBalanceTable.binId, binId),
        ne(inventoryBalanceTable.onHand, "0"),
      ),
    )
    .orderBy(
      asc(itemTable.number),
      asc(itemTable.revision),
      FIRST_EXPIRY,
      asc(lotTable.number),
    )
    .limit(MAX_CONTENTS + 1);
  const page = rows.slice(0, MAX_CONTENTS);
  const hidden = await hiddenPlaces(
    workspaceId,
    viewer,
    page.map((row) => ({
      itemId: row.item.id,
      categoryId: row.categoryId,
      siteId: row.siteId,
      binKey: binId,
    })),
  );
  return {
    bin: binView(bin),
    stock: page.map((row) => ({
      item: itemView(row.item),
      lot: row.lot,
      onHand:
        viewer.read && !hidden.has(placeKey(row.item.id, row.siteId, binId))
          ? addDecimal(row.onHand, "0")
          : null,
    })),
    more: rows.length > MAX_CONTENTS,
  };
}

export async function floorItem(
  workspaceId: string,
  itemId: string,
  viewer: StockViewer,
) {
  const [item] = await items(
    and(inWorkspace.item(workspaceId), eq(itemTable.id, itemId)),
    1,
  );
  if (!item) throw new HTTPException(404, { message: "Item not found" });
  const rows = await db
    .select({
      siteId: siteTable.id,
      siteName: siteTable.name,
      categoryId: itemTable.categoryId,
      binKey: inventoryBalanceTable.binKey,
      lot: lotSelection,
      onHand: inventoryBalanceTable.onHand,
      bin: {
        id: registerItemTable.id,
        code: registerItemTable.code,
        name: registerItemTable.name,
      },
      active: inventoryLocationTable.active,
      nettable: inventoryLocationTable.nettable,
    })
    .from(inventoryBalanceTable)
    .innerJoin(itemTable, eq(itemTable.id, inventoryBalanceTable.itemId))
    .innerJoin(siteTable, eq(siteTable.id, inventoryBalanceTable.siteId))
    .leftJoin(
      registerItemTable,
      eq(registerItemTable.id, inventoryBalanceTable.binId),
    )
    .leftJoin(
      inventoryLocationTable,
      eq(inventoryLocationTable.registerItemId, inventoryBalanceTable.binId),
    )
    .leftJoin(lotTable, eq(lotTable.id, inventoryBalanceTable.lotId))
    .where(
      and(
        eq(inventoryBalanceTable.workspaceId, workspaceId),
        eq(inventoryBalanceTable.itemId, itemId),
        ne(inventoryBalanceTable.onHand, "0"),
      ),
    )
    .orderBy(
      asc(siteTable.name),
      asc(registerItemTable.code),
      FIRST_EXPIRY,
      asc(lotTable.number),
    )
    .limit(MAX_CONTENTS + 1);
  const page = rows.slice(0, MAX_CONTENTS);
  const hidden = await hiddenPlaces(
    workspaceId,
    viewer,
    page.map((row) => ({
      itemId,
      categoryId: row.categoryId,
      siteId: row.siteId,
      binKey: row.binKey,
    })),
  );
  return {
    item: itemView(item),
    places: page.map((row) => ({
      site: { id: row.siteId, name: row.siteName },
      bin: row.bin
        ? {
            ...row.bin,
            site: { id: row.siteId, name: row.siteName },
            active: row.active ?? true,
            nettable: row.nettable ?? true,
          }
        : null,
      lot: row.lot,
      onHand:
        viewer.read && !hidden.has(placeKey(itemId, row.siteId, row.binKey))
          ? addDecimal(row.onHand, "0")
          : null,
    })),
    more: rows.length > MAX_CONTENTS,
  };
}

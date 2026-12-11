import { addDecimal, compareDecimal } from "@margaya/apps";
import { and, asc, eq, ilike, inArray, or, type SQL, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  inventoryBalanceTable,
  inventoryLocationTable,
  itemTable,
  lotTable,
  registerItemTable,
  siteTable,
  unitTable,
} from "../database/schema";
import type { StockViewer } from "../inventory-count/access";
import { hiddenPlaces, placeKey } from "../inventory-count/floor";
import { escapeLikePattern } from "../search/like-pattern";
import {
  addDays,
  isExpired,
  loadItemLotRules,
  loadLotProperties,
  todayAtSites,
} from "./rules";

// The lots a form offers for one item, first expiry first. "In stock" gives
// one row per lot and place, so a form can fill itself in that order.
//
// The same quantities are kept quiet as on the floor Scan page: without
// stock:read, and for places an open blind count covers.

export async function itemLots(
  input: {
    workspaceId: string;
    itemId: string;
    siteId?: string;
    /** "none" for stock in no location; left out for every place. */
    binId?: string;
    q?: string;
    ids?: string[];
    scope: "in_stock" | "all";
    limit: number;
  },
  viewer: StockViewer,
) {
  const { workspaceId, itemId, siteId, binId, limit } = input;
  const [item] = await db
    .select({
      tracking: itemTable.tracking,
      categoryId: itemTable.categoryId,
      unit: { code: unitTable.code, decimals: unitTable.decimals },
    })
    .from(itemTable)
    .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
    .where(
      and(eq(itemTable.id, itemId), eq(itemTable.workspaceId, workspaceId)),
    )
    .limit(1);
  if (!item) throw new HTTPException(404, { message: "Item not found" });
  const text = input.q?.trim();
  const pattern = text ? `%${escapeLikePattern(text)}%` : null;
  const lotFilter: (SQL | undefined)[] = [
    eq(lotTable.workspaceId, workspaceId),
    eq(lotTable.itemId, itemId),
    input.ids ? inArray(lotTable.id, input.ids) : undefined,
    pattern
      ? or(
          ilike(lotTable.number, pattern),
          ilike(lotTable.supplierLot, pattern),
        )
      : undefined,
  ];
  const place = and(
    eq(inventoryBalanceTable.lotId, lotTable.id),
    sql`${inventoryBalanceTable.onHand} <> 0`,
    siteId ? eq(inventoryBalanceTable.siteId, siteId) : undefined,
    binId
      ? eq(inventoryBalanceTable.binKey, binId === "none" ? "" : binId)
      : undefined,
  );
  const rows = await db
    .select({
      id: lotTable.id,
      number: lotTable.number,
      status: lotTable.status,
      expiresOn: lotTable.expiresOn,
      siteId: siteTable.id,
      siteName: siteTable.name,
      binId: registerItemTable.id,
      binCode: registerItemTable.code,
      binKey: inventoryBalanceTable.binKey,
      nettable: inventoryLocationTable.nettable,
      onHand: inventoryBalanceTable.onHand,
    })
    .from(lotTable)
    .leftJoin(inventoryBalanceTable, place)
    .leftJoin(siteTable, eq(siteTable.id, inventoryBalanceTable.siteId))
    .leftJoin(
      registerItemTable,
      eq(registerItemTable.id, inventoryBalanceTable.binId),
    )
    .leftJoin(
      inventoryLocationTable,
      eq(inventoryLocationTable.registerItemId, inventoryBalanceTable.binId),
    )
    .where(
      and(
        ...lotFilter,
        input.scope === "in_stock"
          ? sql`${inventoryBalanceTable.onHand} is not null`
          : undefined,
      ),
    )
    .orderBy(
      sql`${lotTable.expiresOn} asc nulls last`,
      asc(lotTable.createdAt),
      asc(lotTable.number),
      asc(registerItemTable.code),
    )
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const siteIds = page.flatMap((row) => row.siteId ?? siteId ?? []);
  const [allRules, properties, today, hidden] = await Promise.all([
    loadItemLotRules(db, workspaceId, [itemId]),
    loadLotProperties(db, [itemId]),
    todayAtSites(db, workspaceId, siteIds),
    hiddenPlaces(
      workspaceId,
      viewer,
      page.flatMap((row) =>
        row.siteId
          ? [
              {
                itemId,
                categoryId: item.categoryId,
                siteId: row.siteId,
                binKey: row.binKey ?? "",
              },
            ]
          : [],
      ),
    ),
  ]);
  const rules = allRules.get(itemId);
  if (!rules) throw new Error("loadItemLotRules left the item out");
  const fallback = new Date().toISOString().slice(0, 10);
  return {
    tracking: item.tracking,
    unit: item.unit,
    expiredPolicy: rules.expiredPolicy,
    shelfLifeMode: rules.shelfLifeMode,
    properties: (properties.get(itemId) ?? []).map(
      ({ id, label, type, options, required }) => ({
        id,
        label,
        type,
        options,
        required,
      }),
    ),
    lots: page.map((row) => {
      const day = today.get(row.siteId ?? siteId ?? "") ?? fallback;
      const expired = isExpired(row.expiresOn, day);
      const shown =
        viewer.read &&
        !hidden.has(placeKey(itemId, row.siteId ?? "", row.binKey ?? ""));
      return {
        id: row.id,
        number: row.number,
        status: row.status,
        expiresOn: row.expiresOn,
        expired,
        nearExpiry:
          !expired &&
          row.expiresOn !== null &&
          row.expiresOn <= addDays(day, rules.nearExpiryDays),
        site:
          row.siteId === null
            ? null
            : { id: row.siteId, name: row.siteName ?? "" },
        bin:
          row.binId === null
            ? null
            : {
                id: row.binId,
                code: row.binCode ?? "",
                nettable: row.nettable ?? true,
              },
        onHand: shown ? addDecimal(row.onHand ?? "0", "0") : null,
        usable:
          row.status === "available" &&
          !expired &&
          (row.nettable ?? true) &&
          compareDecimal(row.onHand ?? "0", "0") > 0,
      };
    }),
    more: rows.length > limit,
  };
}

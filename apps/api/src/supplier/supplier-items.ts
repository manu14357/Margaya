import {
  compareDecimal,
  decimalPlaces,
  isDecimalString,
  roundDecimal,
} from "@margaya/apps";
import {
  and,
  asc,
  count,
  desc,
  eq,
  ilike,
  inArray,
  or,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { HTTPException } from "hono/http-exception";
import type { Executor } from "../approval-policy/service";
import db from "../database";
import {
  itemTable,
  supplierItemPriceTable,
  supplierItemTable,
  supplierTable,
  unitTable,
} from "../database/schema";
import { unitFactor } from "../inventory/catalog";
import { publishPurchasingChange, recordEvent } from "../purchasing/platform";
import { SUPPLIER_RECORD_TYPE } from "../purchasing/types";
import { escapeLikePattern } from "../search/like-pattern";
import { CSV_BOM, csvLine } from "../task-export/encoders/csv";
import { assertPreflight, type Transaction } from "../utils/posting";
import {
  bad,
  cleanCurrency,
  cleanLine,
  cleanNotes,
  isUniqueViolation,
} from "./clean";
import { loadSupplier, type SupplierRow } from "./lookup";
import { lockSupplier } from "./suppliers";
import {
  MAX_NOTES,
  MAX_PRICE_BREAKS,
  MAX_SHORT_TEXT,
  MAX_SUPPLIER_ITEMS,
  type PriceSource,
  SUPPLIER_ITEM_NOT_FOUND,
} from "./types";

// What a supplier sells us: our item, their part number, how they pack it
// and their prices. Prices are per purchase unit. `showPrices` false answers
// null in every price, so a reader learns that a price exists, not what it
// is; nothing here puts a price in history or events.

const ownUnit = alias(unitTable, "supplier_item_own_unit");
const purchaseUnit = alias(unitTable, "supplier_item_purchase_unit");

/** "12.500000" reads "12.5"; a numeric column pads with zeros. */
function plain(value: string): string;
function plain(value: string | null): string | null;
function plain(value: string | null) {
  if (value === null || !value.includes(".")) return value;
  return value.replace(/0+$/, "").replace(/\.$/, "");
}

type Filter = { supplierId?: string; itemId?: string; ids?: string[] };

async function selectItems(
  executor: Executor,
  workspaceId: string,
  filter: Filter,
  page: { q?: string; limit: number; offset: number },
) {
  const text = page.q?.trim();
  const pattern = text ? `%${escapeLikePattern(text)}%` : null;
  const where = and(
    eq(supplierItemTable.workspaceId, workspaceId),
    filter.supplierId
      ? eq(supplierItemTable.supplierId, filter.supplierId)
      : undefined,
    filter.itemId ? eq(supplierItemTable.itemId, filter.itemId) : undefined,
    filter.ids ? inArray(supplierItemTable.id, filter.ids) : undefined,
    pattern
      ? or(
          ilike(itemTable.number, pattern),
          ilike(itemTable.name, pattern),
          ilike(supplierItemTable.supplierPartNumber, pattern),
        )
      : undefined,
  );
  const rows = await executor
    .select({
      link: supplierItemTable,
      supplier: {
        id: supplierTable.id,
        number: supplierTable.number,
        name: supplierTable.name,
        status: supplierTable.status,
        approvedAt: supplierTable.approvedAt,
        currency: supplierTable.currency,
        leadTimeDays: supplierTable.leadTimeDays,
      },
      item: {
        id: itemTable.id,
        number: itemTable.number,
        revision: itemTable.revision,
        name: itemTable.name,
        active: itemTable.active,
      },
      unit: { id: ownUnit.id, code: ownUnit.code },
      purchaseUnit: { id: purchaseUnit.id, code: purchaseUnit.code },
    })
    .from(supplierItemTable)
    .innerJoin(
      supplierTable,
      eq(supplierTable.id, supplierItemTable.supplierId),
    )
    .innerJoin(itemTable, eq(itemTable.id, supplierItemTable.itemId))
    .innerJoin(ownUnit, eq(ownUnit.id, itemTable.unitId))
    .leftJoin(
      purchaseUnit,
      eq(purchaseUnit.id, supplierItemTable.purchaseUnitId),
    )
    .where(where)
    .orderBy(
      ...(filter.itemId
        ? [
            desc(supplierItemTable.preferred),
            desc(supplierItemTable.active),
            asc(sql`lower(${supplierTable.name})`),
          ]
        : [asc(sql`lower(${itemTable.number})`), asc(itemTable.revision)]),
      asc(supplierItemTable.id),
    )
    .limit(page.limit)
    .offset(page.offset);
  const [total] = await executor
    .select({ value: count() })
    .from(supplierItemTable)
    .innerJoin(itemTable, eq(itemTable.id, supplierItemTable.itemId))
    .where(where);
  return { rows, total: total?.value ?? 0 };
}

type ItemRow = Awaited<ReturnType<typeof selectItems>>["rows"][number];
type PriceRow = typeof supplierItemPriceTable.$inferSelect;

async function pricesOf(executor: Executor, linkIds: string[]) {
  const byLink = new Map<string, PriceRow[]>();
  if (linkIds.length === 0) return byLink;
  const rows = await executor
    .select()
    .from(supplierItemPriceTable)
    .where(inArray(supplierItemPriceTable.supplierItemId, linkIds))
    .orderBy(
      asc(supplierItemPriceTable.currency),
      asc(supplierItemPriceTable.minQuantity),
    );
  for (const row of rows) {
    const list = byLink.get(row.supplierItemId);
    if (list) list.push(row);
    else byLink.set(row.supplierItemId, [row]);
  }
  return byLink;
}

function shape(row: ItemRow, prices: PriceRow[], showPrices: boolean) {
  return {
    id: row.link.id,
    supplier: {
      id: row.supplier.id,
      number: row.supplier.number,
      name: row.supplier.name,
      status: row.supplier.status,
      approved: row.supplier.approvedAt !== null,
      currency: row.supplier.currency,
    },
    item: row.item,
    supplierPartNumber: row.link.supplierPartNumber,
    unit: row.unit,
    purchaseUnit: row.purchaseUnit?.id ? row.purchaseUnit : row.unit,
    conversionFactor: plain(row.link.conversionFactor),
    minOrderQuantity: plain(row.link.minOrderQuantity),
    orderMultiple: plain(row.link.orderMultiple),
    /** This item's own lead time; the supplier's applies when null. */
    leadTimeDays: row.link.leadTimeDays,
    supplierLeadTimeDays: row.supplier.leadTimeDays,
    preferred: row.link.preferred,
    active: row.link.active,
    notes: row.link.notes,
    prices: prices.map((price) => ({
      id: price.id,
      minQuantity: plain(price.minQuantity),
      unitPrice: showPrices ? plain(price.unitPrice) : null,
      currency: price.currency,
      source: price.source as PriceSource,
      validFrom: price.validFrom,
    })),
    updatedAt: row.link.updatedAt,
  };
}

/** Supplier items, of one supplier or of one item, with their prices. */
export async function listSupplierItems(
  workspaceId: string,
  query: {
    supplierId?: string;
    itemId?: string;
    q?: string;
    limit: number;
    offset: number;
  },
  showPrices: boolean,
) {
  const { rows, total } = await selectItems(db, workspaceId, query, query);
  const prices = await pricesOf(
    db,
    rows.map((row) => row.link.id),
  );
  return {
    items: rows.map((row) =>
      shape(row, prices.get(row.link.id) ?? [], showPrices),
    ),
    total,
    pricesHidden: !showPrices,
  };
}

async function oneItem(
  workspaceId: string,
  supplierItemId: string,
  showPrices: boolean,
) {
  const { rows } = await selectItems(
    db,
    workspaceId,
    { ids: [supplierItemId] },
    { limit: 1, offset: 0 },
  );
  const [row] = rows;
  if (!row) throw new HTTPException(404, { message: SUPPLIER_ITEM_NOT_FOUND });
  const prices = await pricesOf(db, [supplierItemId]);
  return shape(row, prices.get(supplierItemId) ?? [], showPrices);
}

export type SupplierItemInput = {
  supplierPartNumber?: string | null;
  purchaseUnitId?: string | null;
  conversionFactor?: string | null;
  minOrderQuantity?: string | null;
  orderMultiple?: string | null;
  leadTimeDays?: number | null;
  preferred?: boolean;
  active?: boolean;
  notes?: string | null;
};

type NumberLimits = { digits: number; decimals: number; zero?: boolean };
export const QUANTITY: NumberLimits = { digits: 12, decimals: 6 };
export const FACTOR: NumberLimits = { digits: 12, decimals: 12 };
export const PRICE: NumberLimits = { digits: 12, decimals: 6, zero: true };

/** A typed number that fits its column, or 400 naming the field. */
export function cleanNumber(
  raw: string,
  field: string,
  limits: NumberLimits,
): string {
  const text = raw.trim();
  if (
    !isDecimalString(text) ||
    text.startsWith("-") ||
    decimalPlaces(text) > limits.decimals ||
    (text.split(".")[0] ?? "").replace(/^0+/, "").length > limits.digits
  ) {
    bad(
      `${field}: a number with at most ${limits.decimals} decimals`,
      "number_decimals",
      { decimals: limits.decimals },
    );
  }
  if (!limits.zero && compareDecimal(text, "0", limits.decimals) <= 0) {
    bad(`${field}: must be above zero`, "positive_number");
  }
  return roundDecimal(text, limits.decimals);
}

/**
 * The purchase unit and how many of the item's own unit it holds. Without a
 * purchase unit, or with the item's own, that is one. Otherwise the factor
 * is the one given, or comes from the workspace's unit conversions.
 */
async function resolveUnit(
  tx: Transaction,
  input: {
    workspaceId: string;
    itemUnitId: string;
    purchaseUnitId: string | null;
    conversionFactor: string | null | undefined;
  },
): Promise<{ purchaseUnitId: string | null; conversionFactor: string }> {
  const { purchaseUnitId, itemUnitId } = input;
  const given = input.conversionFactor
    ? cleanNumber(input.conversionFactor, "conversionFactor", FACTOR)
    : null;
  if (!purchaseUnitId || purchaseUnitId === itemUnitId) {
    if (given && compareDecimal(given, "1", 12) !== 0) {
      bad("conversionFactor: choose the unit the supplier sells in first");
    }
    return { purchaseUnitId: null, conversionFactor: "1" };
  }
  const [unit] = await tx
    .select({ id: unitTable.id, code: unitTable.code })
    .from(unitTable)
    .where(
      and(
        eq(unitTable.id, purchaseUnitId),
        eq(unitTable.workspaceId, input.workspaceId),
      ),
    )
    .limit(1);
  if (!unit) bad("purchaseUnitId: not a unit of this workspace");
  const factor =
    given ??
    (await unitFactor(tx, input.workspaceId, purchaseUnitId, itemUnitId));
  if (!factor) {
    bad(
      `conversionFactor: enter how many of the item's own unit one ${unit.code} holds`,
    );
  }
  return { purchaseUnitId, conversionFactor: factor };
}

function cleanFields(input: SupplierItemInput) {
  return {
    ...(input.supplierPartNumber !== undefined
      ? {
          supplierPartNumber: cleanLine(
            input.supplierPartNumber,
            "supplierPartNumber",
            MAX_SHORT_TEXT,
          ),
        }
      : {}),
    ...(input.minOrderQuantity !== undefined
      ? {
          minOrderQuantity: input.minOrderQuantity
            ? cleanNumber(input.minOrderQuantity, "minOrderQuantity", QUANTITY)
            : null,
        }
      : {}),
    ...(input.orderMultiple !== undefined
      ? {
          orderMultiple: input.orderMultiple
            ? cleanNumber(input.orderMultiple, "orderMultiple", QUANTITY)
            : null,
        }
      : {}),
    ...(input.leadTimeDays !== undefined
      ? { leadTimeDays: input.leadTimeDays }
      : {}),
    ...(input.active !== undefined ? { active: input.active } : {}),
    ...(input.notes !== undefined
      ? { notes: cleanNotes(input.notes, "notes", MAX_NOTES) }
      : {}),
  };
}

/** Two suppliers were made the preferred one at the same moment. */
export function rethrowPreferred(error: unknown): never {
  if (isUniqueViolation(error, "supplier_item_preferred_unique")) {
    throw new HTTPException(409, {
      message:
        "Someone chose another preferred supplier for this item just now. Try again.",
    });
  }
  throw error;
}

/** One preferred supplier per item: the earlier one steps back. */
async function clearPreferred(tx: Transaction, itemId: string) {
  await tx
    .update(supplierItemTable)
    .set({ preferred: false })
    .where(
      and(
        eq(supplierItemTable.itemId, itemId),
        eq(supplierItemTable.preferred, true),
      ),
    );
}

type Ref = { workspaceId: string; supplierId: string; userId: string };
type ItemRef = Ref & { supplierItemId: string };

async function writeHistory(
  tx: Transaction,
  ref: Ref,
  action: string,
  itemNumber: string,
  extra: Record<string, unknown> = {},
) {
  await recordEvent(tx, {
    workspaceId: ref.workspaceId,
    recordType: SUPPLIER_RECORD_TYPE,
    recordId: ref.supplierId,
    action,
    actorId: ref.userId,
    changes: { item: itemNumber, ...extra },
  });
}

function announce(ref: Ref) {
  return publishPurchasingChange({
    workspaceId: ref.workspaceId,
    recordType: SUPPLIER_RECORD_TYPE,
    recordId: ref.supplierId,
  });
}

export async function addSupplierItem(
  ref: Ref,
  input: SupplierItemInput & { itemId: string },
  showPrices: boolean,
) {
  const id = await db.transaction(async (tx) => {
    await lockSupplier(tx, ref.workspaceId, ref.supplierId);
    const [item] = await tx
      .select({
        id: itemTable.id,
        number: itemTable.number,
        unitId: itemTable.unitId,
      })
      .from(itemTable)
      .where(
        and(
          eq(itemTable.id, input.itemId),
          eq(itemTable.workspaceId, ref.workspaceId),
        ),
      )
      .limit(1);
    if (!item) bad("itemId: not an item of this workspace");
    const [total] = await tx
      .select({ value: count() })
      .from(supplierItemTable)
      .where(eq(supplierItemTable.supplierId, ref.supplierId));
    if ((total?.value ?? 0) >= MAX_SUPPLIER_ITEMS) {
      bad(`A supplier has at most ${MAX_SUPPLIER_ITEMS} items`);
    }
    const unit = await resolveUnit(tx, {
      workspaceId: ref.workspaceId,
      itemUnitId: item.unitId,
      purchaseUnitId: input.purchaseUnitId ?? null,
      conversionFactor: input.conversionFactor,
    });
    if (input.preferred) await clearPreferred(tx, item.id);
    const [row] = await tx
      .insert(supplierItemTable)
      .values({
        ...cleanFields(input),
        ...unit,
        workspaceId: ref.workspaceId,
        supplierId: ref.supplierId,
        itemId: item.id,
        preferred: input.preferred ?? false,
      })
      .onConflictDoNothing({
        target: [supplierItemTable.supplierId, supplierItemTable.itemId],
      })
      .returning({ id: supplierItemTable.id })
      .catch(rethrowPreferred);
    if (!row) {
      throw new HTTPException(409, {
        message: `${item.number} is already on this supplier's list`,
      });
    }
    await writeHistory(tx, ref, "item_added", item.number);
    return row.id;
  });
  await announce(ref);
  return oneItem(ref.workspaceId, id, showPrices);
}

async function lockLink(tx: Transaction, ref: ItemRef) {
  await lockSupplier(tx, ref.workspaceId, ref.supplierId);
  const [row] = await tx
    .select({
      link: supplierItemTable,
      itemNumber: itemTable.number,
      itemUnitId: itemTable.unitId,
    })
    .from(supplierItemTable)
    .innerJoin(itemTable, eq(itemTable.id, supplierItemTable.itemId))
    .where(
      and(
        eq(supplierItemTable.id, ref.supplierItemId),
        eq(supplierItemTable.supplierId, ref.supplierId),
        eq(supplierItemTable.workspaceId, ref.workspaceId),
      ),
    )
    .for("update", { of: supplierItemTable })
    .limit(1);
  if (!row) throw new HTTPException(404, { message: SUPPLIER_ITEM_NOT_FOUND });
  return row;
}

/** The unit fields to write, or null when they stay as they are. */
async function changedUnit(
  tx: Transaction,
  ref: ItemRef,
  link: typeof supplierItemTable.$inferSelect,
  itemUnitId: string,
  input: SupplierItemInput,
) {
  if (
    input.purchaseUnitId === undefined &&
    input.conversionFactor === undefined
  ) {
    return null;
  }
  const sameUnit =
    input.purchaseUnitId === undefined ||
    input.purchaseUnitId === link.purchaseUnitId ||
    (link.purchaseUnitId === null && input.purchaseUnitId === itemUnitId);
  const next = await resolveUnit(tx, {
    workspaceId: ref.workspaceId,
    itemUnitId,
    purchaseUnitId: sameUnit
      ? link.purchaseUnitId
      : (input.purchaseUnitId ?? null),
    conversionFactor:
      input.conversionFactor === undefined && sameUnit
        ? link.conversionFactor
        : input.conversionFactor,
  });
  const changed =
    next.purchaseUnitId !== link.purchaseUnitId ||
    compareDecimal(next.conversionFactor, link.conversionFactor, 12) !== 0;
  return changed ? next : null;
}

export async function updateSupplierItem(
  ref: ItemRef,
  input: SupplierItemInput,
  options: { showPrices: boolean; acknowledgedWarnings?: string[] },
) {
  await db.transaction(async (tx) => {
    const { link, itemNumber, itemUnitId } = await lockLink(tx, ref);
    const unit = await changedUnit(tx, ref, link, itemUnitId, input);
    if (unit) {
      const [prices] = await tx
        .select({ value: count() })
        .from(supplierItemPriceTable)
        .where(eq(supplierItemPriceTable.supplierItemId, link.id));
      if ((prices?.value ?? 0) > 0) {
        assertPreflight(
          [
            {
              code: "supplier_prices_per_unit",
              severity: "warn",
              message:
                "The saved prices are per purchase unit. Check them after changing the unit.",
              target: { type: "supplier_item", id: link.id },
            },
          ],
          options.acknowledgedWarnings,
        );
      }
    }
    if (input.preferred && !link.preferred) {
      await clearPreferred(tx, link.itemId);
    }
    await tx
      .update(supplierItemTable)
      .set({
        ...cleanFields(input),
        ...(unit ?? {}),
        ...(input.preferred !== undefined
          ? { preferred: input.preferred }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(supplierItemTable.id, link.id))
      .catch(rethrowPreferred);
    await writeHistory(tx, ref, "item_updated", itemNumber, {
      fields: Object.keys(input).filter(
        (key) => key !== "acknowledgedWarnings",
      ),
    });
  });
  await announce(ref);
  return oneItem(ref.workspaceId, ref.supplierItemId, options.showPrices);
}

export async function removeSupplierItem(ref: ItemRef) {
  await db.transaction(async (tx) => {
    const { link, itemNumber } = await lockLink(tx, ref);
    await tx.delete(supplierItemTable).where(eq(supplierItemTable.id, link.id));
    await writeHistory(tx, ref, "item_removed", itemNumber);
  });
  await announce(ref);
  return { id: ref.supplierItemId, deleted: true as const };
}

export type PriceInput = {
  minQuantity: string;
  unitPrice: string;
  currency: string;
  validFrom?: string | null;
};

export const priceKey = (price: { currency: string; minQuantity: string }) =>
  `${price.currency}:${plain(roundDecimal(price.minQuantity))}`;

function cleanPrices(input: PriceInput[]) {
  if (input.length > MAX_PRICE_BREAKS) {
    bad(`prices: at most ${MAX_PRICE_BREAKS} price breaks`);
  }
  const prices = input.map((price, index) => {
    const at = `prices[${index}]`;
    return {
      minQuantity: cleanNumber(
        price.minQuantity,
        `${at}.minQuantity`,
        QUANTITY,
      ),
      unitPrice: cleanNumber(price.unitPrice, `${at}.unitPrice`, PRICE),
      currency: cleanCurrency(price.currency, `${at}.currency`),
      validFrom: price.validFrom || null,
    };
  });
  if (new Set(prices.map(priceKey)).size !== prices.length) {
    bad("prices: each quantity appears once per currency");
  }
  return prices;
}

/**
 * Replaces the item's price breaks. A break that did not change keeps where
 * it came from (a quote or an order); a new or changed one is "manual". Only
 * people who see prices reach this, so nobody overwrites what they can't see.
 */
export async function setSupplierItemPrices(ref: ItemRef, input: PriceInput[]) {
  const wanted = cleanPrices(input);
  const changedAnything = await db.transaction(async (tx) => {
    const { link, itemNumber } = await lockLink(tx, ref);
    const current = await tx
      .select()
      .from(supplierItemPriceTable)
      .where(eq(supplierItemPriceTable.supplierItemId, link.id));
    const before = new Map(current.map((row) => [priceKey(row), row]));
    const keep = new Set(wanted.map(priceKey));
    const removed = current.filter((row) => !keep.has(priceKey(row)));
    const changed = wanted.filter((price) => {
      const old = before.get(priceKey(price));
      return (
        !old ||
        compareDecimal(old.unitPrice, price.unitPrice) !== 0 ||
        old.validFrom !== price.validFrom
      );
    });
    if (removed.length === 0 && changed.length === 0) return false;
    if (removed.length > 0) {
      await tx.delete(supplierItemPriceTable).where(
        inArray(
          supplierItemPriceTable.id,
          removed.map((row) => row.id),
        ),
      );
    }
    for (const price of changed) {
      const values = {
        unitPrice: price.unitPrice,
        validFrom: price.validFrom,
        source: "manual" as const,
        sourceId: null,
        createdBy: ref.userId,
      };
      const old = before.get(priceKey(price));
      if (old) {
        await tx
          .update(supplierItemPriceTable)
          .set({ ...values, updatedAt: new Date() })
          .where(eq(supplierItemPriceTable.id, old.id));
      } else {
        await tx.insert(supplierItemPriceTable).values({
          ...values,
          workspaceId: ref.workspaceId,
          supplierItemId: link.id,
          minQuantity: price.minQuantity,
          currency: price.currency,
        });
      }
    }
    // How many breaks changed; never the prices.
    await writeHistory(tx, ref, "prices_changed", itemNumber, {
      changed: changed.length,
      removed: removed.length,
    });
    return true;
  });
  if (changedAnything) await announce(ref);
  return oneItem(ref.workspaceId, ref.supplierItemId, true);
}

const ITEM_COLUMNS = [
  "item_number",
  "item_revision",
  "item_name",
  "supplier_part_number",
  "purchase_unit",
  "units_per_purchase_unit",
  "item_unit",
  "min_order_quantity",
  "order_multiple",
  "lead_time_days",
  "preferred",
  "active",
];
const PRICE_COLUMNS = ["from_quantity", "unit_price", "currency", "valid_from"];

/**
 * One supplier's items as CSV, one line per price break, in the columns that
 * supplier-item-csv.ts imports. Without the right
 * to see prices the price columns are left out, not emptied, so the file
 * can't be mistaken for a price list.
 */
export async function exportSupplierItems(
  workspaceId: string,
  supplierId: string,
  showPrices: boolean,
): Promise<{ csv: string; rows: number; supplier: SupplierRow }> {
  const supplier = await loadSupplier(db, workspaceId, supplierId);
  const { items } = await listSupplierItems(
    workspaceId,
    { supplierId, limit: MAX_SUPPLIER_ITEMS, offset: 0 },
    showPrices,
  );
  let csv =
    CSV_BOM +
    csvLine(showPrices ? [...ITEM_COLUMNS, ...PRICE_COLUMNS] : ITEM_COLUMNS);
  for (const row of items) {
    const base = [
      row.item.number,
      row.item.revision,
      row.item.name,
      row.supplierPartNumber,
      row.purchaseUnit.code,
      row.conversionFactor,
      row.unit.code,
      row.minOrderQuantity,
      row.orderMultiple,
      row.leadTimeDays,
      String(row.preferred),
      String(row.active),
    ];
    if (!showPrices) {
      csv += csvLine(base);
      continue;
    }
    for (const price of row.prices.length > 0 ? row.prices : [null]) {
      csv += csvLine([
        ...base,
        price?.minQuantity ?? null,
        price?.unitPrice ?? null,
        price?.currency ?? null,
        price?.validFrom ?? null,
      ]);
    }
  }
  return { csv, rows: items.length, supplier };
}

/**
 * Gives an item's new revision the suppliers and prices of the one before.
 * Running twice adds nothing, and what someone already set stays.
 */
export async function copySupplierItems(
  workspaceId: string,
  fromItemId: string,
  toItemId: string,
) {
  await db.transaction(async (tx) => {
    const links = await tx
      .select()
      .from(supplierItemTable)
      .where(
        and(
          eq(supplierItemTable.workspaceId, workspaceId),
          eq(supplierItemTable.itemId, fromItemId),
        ),
      );
    for (const link of links) {
      const { id, createdAt: _created, updatedAt: _updated, ...values } = link;
      const [copy] = await tx
        .insert(supplierItemTable)
        .values({ ...values, itemId: toItemId })
        .onConflictDoNothing()
        .returning({ id: supplierItemTable.id });
      if (!copy) continue;
      const prices = await tx
        .select()
        .from(supplierItemPriceTable)
        .where(eq(supplierItemPriceTable.supplierItemId, id));
      if (prices.length === 0) continue;
      await tx.insert(supplierItemPriceTable).values(
        prices.map((price) => ({
          workspaceId: price.workspaceId,
          supplierItemId: copy.id,
          minQuantity: price.minQuantity,
          unitPrice: price.unitPrice,
          currency: price.currency,
          source: price.source,
          sourceId: price.sourceId,
          validFrom: price.validFrom,
          createdBy: price.createdBy,
        })),
      );
    }
  });
}

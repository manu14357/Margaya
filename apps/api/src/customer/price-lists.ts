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
import { HTTPException } from "hono/http-exception";
import { loadCompanyProfile } from "../company-profile/service";
import db from "../database";
import {
  customerTable,
  itemTable,
  priceListItemTable,
  priceListTable,
  unitTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { diffFields } from "../record-event";
import { escapeLikePattern } from "../search/like-pattern";
import {
  bad,
  cleanCurrency,
  cleanLine,
  isUniqueViolation,
  requiredLine,
} from "../supplier/clean";
import type { Transaction } from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import { knownType } from "./customers";
import {
  publishCustomerChange,
  recordEvent,
  removeRecordData,
} from "./platform";
import { customerPartNumbers, loadCustomer, pricesFor } from "./service";
import {
  MAX_PRICE_BREAKS,
  PRICE_LIST_EVENT,
  PRICE_LIST_RECORD_TYPE,
  type PriceListEvent,
} from "./types";

// Price lists: the only writer of price_list and price_list_item. One
// default list per currency holds the items' own sale prices; it is made the
// first time someone types one. Every route here needs sales_price:read; the
// history says which item changed, never the price.

export type PriceListRow = typeof priceListTable.$inferSelect;
export type PriceListInput = {
  name: string;
  currency?: string;
  isDefault?: boolean;
  customerType?: string | null;
  validFrom?: string | null;
  validTo?: string | null;
  active?: boolean;
};
export type BreakInput = { minQuantity: string; unitPrice: string };

export const PRICE_LIST_NOT_FOUND = "Price list not found";
const ITEM_NOT_FOUND = "Item not found";
const DEFAULT_STAYS =
  "The default list holds the items' sale prices: it is always in use, for every customer.";

export async function loadPriceList(
  executor: Pick<Transaction, "select">,
  workspaceId: string,
  priceListId: string,
): Promise<PriceListRow> {
  const [row] = await executor
    .select()
    .from(priceListTable)
    .where(
      and(
        eq(priceListTable.id, priceListId),
        eq(priceListTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  if (!row) throw new HTTPException(404, { message: PRICE_LIST_NOT_FOUND });
  return row;
}

async function lockPriceList(
  tx: Transaction,
  workspaceId: string,
  priceListId: string,
) {
  await tx
    .select({ id: priceListTable.id })
    .from(priceListTable)
    .where(
      and(
        eq(priceListTable.id, priceListId),
        eq(priceListTable.workspaceId, workspaceId),
      ),
    )
    .for("update");
  return loadPriceList(tx, workspaceId, priceListId);
}

function rethrowTaken(error: unknown): never {
  if (isUniqueViolation(error, "price_list_default_unique")) {
    throw new HTTPException(409, {
      message: "This currency already has a default price list",
    });
  }
  if (isUniqueViolation(error)) {
    throw new HTTPException(409, {
      message: "Another price list already has this name",
    });
  }
  throw error;
}

const changed = (workspaceId: string, recordId: string) =>
  publishCustomerChange({
    workspaceId,
    recordType: PRICE_LIST_RECORD_TYPE,
    recordId,
  });

const audited = ({
  workspaceId,
  userId,
  priceListId,
  name,
  change,
}: PriceListEvent) =>
  publishEvent(PRICE_LIST_EVENT, {
    workspaceId,
    userId,
    priceListId,
    name,
    change,
  });

function assertDates(from: string | null, to: string | null) {
  if (from && to && from > to) bad("validTo: before validFrom");
}

/** The breaks, cleaned and in order; each quantity once. */
export function cleanBreaks(input: readonly BreakInput[]): BreakInput[] {
  if (input.length > MAX_PRICE_BREAKS) {
    bad(`breaks: at most ${MAX_PRICE_BREAKS}`);
  }
  const breaks = input.map((row, index) => {
    const at = `breaks[${index}]`;
    for (const field of ["minQuantity", "unitPrice"] as const) {
      const value = row[field].trim();
      if (
        !isDecimalString(value) ||
        decimalPlaces(value) > 6 ||
        compareDecimal(value, "0") < 0 ||
        compareDecimal(value, "1000000000") >= 0
      ) {
        bad(`${at}.${field}: a number from 0, with at most 6 decimals`);
      }
    }
    if (compareDecimal(row.minQuantity.trim(), "0") === 0) {
      bad(`${at}.minQuantity: above 0`);
    }
    return {
      minQuantity: roundDecimal(row.minQuantity.trim()),
      unitPrice: roundDecimal(row.unitPrice.trim()),
    };
  });
  breaks.sort((a, b) => compareDecimal(a.minQuantity, b.minQuantity));
  if (breaks.some((row, i) => row.minQuantity === breaks[i - 1]?.minQuantity)) {
    bad("breaks: the same quantity twice");
  }
  return breaks;
}

// --- lists ------------------------------------------------------------------

const LIST_ID = sql.raw(`"price_list"."id"`);

export async function listPriceLists(workspaceId: string) {
  const rows = await db
    .select({
      id: priceListTable.id,
      name: priceListTable.name,
      currency: priceListTable.currency,
      isDefault: priceListTable.isDefault,
      customerType: priceListTable.customerType,
      validFrom: priceListTable.validFrom,
      validTo: priceListTable.validTo,
      active: priceListTable.active,
      updatedAt: priceListTable.updatedAt,
      // A select from one table names its columns bare: inside the subquery
      // "id" would be the other table's, so the list's is named in full.
      itemCount: sql<number>`(select count(distinct ${priceListItemTable.itemId})::int from ${priceListItemTable} where ${priceListItemTable.priceListId} = ${LIST_ID})`,
      customerCount: sql<number>`(select count(*)::int from ${customerTable} where ${customerTable.priceListId} = ${LIST_ID})`,
    })
    .from(priceListTable)
    .where(eq(priceListTable.workspaceId, workspaceId))
    .orderBy(
      desc(priceListTable.isDefault),
      desc(priceListTable.active),
      asc(sql`lower(${priceListTable.name})`),
    );
  return { priceLists: rows };
}

export async function priceListDetail(
  workspaceId: string,
  priceListId: string,
) {
  const row = await loadPriceList(db, workspaceId, priceListId);
  const [[items], [users], customers] = await Promise.all([
    db
      .select({
        value: sql<number>`count(distinct ${priceListItemTable.itemId})::int`,
      })
      .from(priceListItemTable)
      .where(eq(priceListItemTable.priceListId, priceListId)),
    db
      .select({ value: count() })
      .from(customerTable)
      .where(eq(customerTable.priceListId, priceListId)),
    db
      .select({
        id: customerTable.id,
        number: customerTable.number,
        name: customerTable.name,
      })
      .from(customerTable)
      .where(eq(customerTable.priceListId, priceListId))
      .orderBy(asc(sql`lower(${customerTable.name})`))
      .limit(50),
  ]);
  return {
    id: row.id,
    name: row.name,
    currency: row.currency,
    isDefault: row.isDefault,
    customerType: row.customerType,
    validFrom: row.validFrom,
    validTo: row.validTo,
    active: row.active,
    itemCount: items?.value ?? 0,
    customerCount: users?.value ?? 0,
    customers,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function createPriceList(input: {
  workspaceId: string;
  userId: string;
  fields: PriceListInput;
  /** Starts with this list's prices; the currencies must match. */
  copyFromId?: string | null;
}): Promise<string> {
  const { workspaceId, userId, fields } = input;
  const name = requiredLine(fields.name, "name", 120);
  const validFrom = fields.validFrom ?? null;
  const validTo = fields.validTo ?? null;
  assertDates(validFrom, validTo);
  const customerType = cleanLine(fields.customerType, "customerType", 60);
  if (fields.isDefault && (customerType || validFrom || validTo)) {
    bad(DEFAULT_STAYS);
  }
  const id = await db.transaction(async (tx) => {
    const source = input.copyFromId
      ? await loadPriceList(tx, workspaceId, input.copyFromId)
      : null;
    const currency = fields.currency
      ? cleanCurrency(fields.currency)
      : (source?.currency ??
        (await loadCompanyProfile(tx, workspaceId)).currency);
    if (source && source.currency !== currency) {
      bad(
        `currency: ${source.name} is in ${source.currency}, and prices are never converted`,
      );
    }
    const [row] = await tx
      .insert(priceListTable)
      .values({
        workspaceId,
        name,
        currency,
        isDefault: fields.isDefault ?? false,
        customerType: customerType
          ? await knownType(tx, workspaceId, customerType)
          : null,
        validFrom,
        validTo,
        active: fields.isDefault ? true : (fields.active ?? true),
        createdBy: userId,
      })
      .returning({ id: priceListTable.id })
      .catch(rethrowTaken);
    if (!row) throw new Error("The price list was not saved");
    if (source) {
      await tx.execute(sql`
        insert into ${priceListItemTable} (id, workspace_id, price_list_id, item_id, min_quantity, unit_price, updated_by)
        select gen_random_uuid()::text, workspace_id, ${row.id}, item_id, min_quantity, unit_price, ${userId}
        from ${priceListItemTable} where price_list_id = ${source.id}`);
    }
    await recordEvent(tx, {
      workspaceId,
      recordType: PRICE_LIST_RECORD_TYPE,
      recordId: row.id,
      action: "created",
      actorId: userId,
      changes: { name, ...(source ? { copiedFrom: source.name } : {}) },
    });
    return row.id;
  });
  await changed(workspaceId, id);
  await audited({ ...input, priceListId: id, name, change: "created" });
  return id;
}

export async function updatePriceList(input: {
  workspaceId: string;
  priceListId: string;
  userId: string;
  fields: Partial<Omit<PriceListInput, "currency" | "isDefault">>;
}): Promise<void> {
  const { workspaceId, fields } = input;
  const name = await db.transaction(async (tx) => {
    const row = await lockPriceList(tx, workspaceId, input.priceListId);
    const customerType =
      fields.customerType === undefined
        ? row.customerType
        : cleanLine(fields.customerType, "customerType", 60);
    const next = {
      name:
        fields.name === undefined
          ? row.name
          : requiredLine(fields.name, "name", 120),
      customerType:
        customerType && customerType !== row.customerType
          ? await knownType(tx, workspaceId, customerType)
          : customerType,
      validFrom:
        fields.validFrom === undefined ? row.validFrom : fields.validFrom,
      validTo: fields.validTo === undefined ? row.validTo : fields.validTo,
      active: fields.active ?? row.active,
    };
    assertDates(next.validFrom, next.validTo);
    if (
      row.isDefault &&
      (next.customerType || next.validFrom || next.validTo || !next.active)
    ) {
      bad(DEFAULT_STAYS);
    }
    await tx
      .update(priceListTable)
      .set({ ...next, updatedAt: new Date() })
      .where(eq(priceListTable.id, row.id))
      .catch(rethrowTaken);
    await recordEvent(tx, {
      workspaceId,
      recordType: PRICE_LIST_RECORD_TYPE,
      recordId: row.id,
      action: "updated",
      actorId: input.userId,
      changes: diffFields(row, next, Object.keys(next)),
    });
    return next.name;
  });
  await changed(workspaceId, input.priceListId);
  await audited({ ...input, name, change: "updated" });
}

/** Its customers fall back to their type's list, else the default one. */
export async function deletePriceList(input: {
  workspaceId: string;
  priceListId: string;
  userId: string;
}) {
  const { workspaceId, priceListId } = input;
  const name = await db.transaction(async (tx) => {
    const row = await lockPriceList(tx, workspaceId, priceListId);
    await tx.delete(priceListTable).where(eq(priceListTable.id, row.id));
    await removeRecordData(tx, {
      workspaceId,
      recordType: PRICE_LIST_RECORD_TYPE,
      recordId: row.id,
    });
    return row.name;
  });
  await changed(workspaceId, priceListId);
  await audited({ ...input, name, change: "deleted" });
  return { id: priceListId, deleted: true as const };
}

// --- prices -----------------------------------------------------------------

const shapeBreaks = (
  rows: readonly { minQuantity: string; unitPrice: string }[],
) =>
  rows
    .map((row) => ({
      minQuantity: roundDecimal(row.minQuantity),
      unitPrice: roundDecimal(row.unitPrice),
    }))
    .sort((a, b) => compareDecimal(a.minQuantity, b.minQuantity));

/** The list's items by number, each with its breaks. */
export async function listPrices(
  workspaceId: string,
  priceListId: string,
  query: { q?: string; limit: number; offset: number },
) {
  await loadPriceList(db, workspaceId, priceListId);
  const text = query.q?.trim();
  const pattern = text ? `%${escapeLikePattern(text)}%` : null;
  const where = and(
    eq(itemTable.workspaceId, workspaceId),
    sql`exists (select 1 from ${priceListItemTable} where ${priceListItemTable.itemId} = ${itemTable.id} and ${priceListItemTable.priceListId} = ${priceListId})`,
    pattern
      ? or(ilike(itemTable.number, pattern), ilike(itemTable.name, pattern))
      : undefined,
  );
  const [items, [total]] = await Promise.all([
    db
      .select({
        id: itemTable.id,
        number: itemTable.number,
        revision: itemTable.revision,
        name: itemTable.name,
        active: itemTable.active,
        unitCode: unitTable.code,
      })
      .from(itemTable)
      .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
      .where(where)
      .orderBy(
        asc(sql`lower(${itemTable.number})`),
        asc(itemTable.revision),
        asc(itemTable.id),
      )
      .limit(query.limit)
      .offset(query.offset),
    db.select({ value: count() }).from(itemTable).where(where),
  ]);
  const rows =
    items.length === 0
      ? []
      : await db
          .select({
            itemId: priceListItemTable.itemId,
            minQuantity: priceListItemTable.minQuantity,
            unitPrice: priceListItemTable.unitPrice,
          })
          .from(priceListItemTable)
          .where(
            and(
              eq(priceListItemTable.priceListId, priceListId),
              inArray(
                priceListItemTable.itemId,
                items.map((item) => item.id),
              ),
            ),
          );
  return {
    items: items.map((item) => ({
      item,
      breaks: shapeBreaks(rows.filter((row) => row.itemId === item.id)),
    })),
    total: total?.value ?? 0,
  };
}

async function writeBreaks(
  tx: Transaction,
  input: {
    list: PriceListRow;
    itemId: string;
    userId: string;
    breaks: BreakInput[];
  },
): Promise<void> {
  const { list, itemId, userId } = input;
  const [item] = await tx
    .select({ number: itemTable.number, revision: itemTable.revision })
    .from(itemTable)
    .where(
      and(
        eq(itemTable.id, itemId),
        eq(itemTable.workspaceId, list.workspaceId),
      ),
    )
    .limit(1);
  if (!item) throw new HTTPException(404, { message: ITEM_NOT_FOUND });
  const own = and(
    eq(priceListItemTable.priceListId, list.id),
    eq(priceListItemTable.itemId, itemId),
  );
  const before = shapeBreaks(
    await tx
      .select({
        minQuantity: priceListItemTable.minQuantity,
        unitPrice: priceListItemTable.unitPrice,
      })
      .from(priceListItemTable)
      .where(own),
  );
  if (JSON.stringify(before) === JSON.stringify(input.breaks)) return;
  await tx.delete(priceListItemTable).where(own);
  if (input.breaks.length > 0) {
    await tx.insert(priceListItemTable).values(
      input.breaks.map((row) => ({
        ...row,
        workspaceId: list.workspaceId,
        priceListId: list.id,
        itemId,
        updatedBy: userId,
      })),
    );
  }
  await tx
    .update(priceListTable)
    .set({ updatedAt: new Date() })
    .where(eq(priceListTable.id, list.id));
  await recordEvent(tx, {
    workspaceId: list.workspaceId,
    recordType: PRICE_LIST_RECORD_TYPE,
    recordId: list.id,
    action: input.breaks.length > 0 ? "price_set" : "price_removed",
    actorId: userId,
    changes: {
      item: item.revision ? `${item.number} ${item.revision}` : item.number,
    },
  });
}

/** Replaces an item's prices on a list; no breaks takes it off the list. */
export async function setItemPrices(input: {
  workspaceId: string;
  priceListId: string;
  itemId: string;
  userId: string;
  breaks: BreakInput[];
}) {
  const breaks = cleanBreaks(input.breaks);
  await db.transaction(async (tx) => {
    const list = await lockPriceList(tx, input.workspaceId, input.priceListId);
    await writeBreaks(tx, { ...input, list, breaks });
  });
  await changed(input.workspaceId, input.priceListId);
  return { itemId: input.itemId, breaks };
}

/** Replaces the prices of several items on a list at once (an import). */
export async function setManyItemPrices(input: {
  workspaceId: string;
  priceListId: string;
  userId: string;
  items: ReadonlyMap<string, BreakInput[]>;
}) {
  await db.transaction(async (tx) => {
    const list = await lockPriceList(tx, input.workspaceId, input.priceListId);
    for (const [itemId, breaks] of input.items) {
      await writeBreaks(tx, {
        list,
        itemId,
        userId: input.userId,
        breaks: cleanBreaks(breaks),
      });
    }
  });
  await changed(input.workspaceId, input.priceListId);
}

/** The item's own sale price in a currency: the default list, made if needed. */
export async function setSalePrice(input: {
  workspaceId: string;
  itemId: string;
  userId: string;
  currency?: string;
  breaks: BreakInput[];
}) {
  const breaks = cleanBreaks(input.breaks);
  const priceListId = await db.transaction(async (tx) => {
    const currency = input.currency
      ? cleanCurrency(input.currency)
      : (await loadCompanyProfile(tx, input.workspaceId)).currency;
    const find = async () =>
      (
        await tx
          .select()
          .from(priceListTable)
          .where(
            and(
              eq(priceListTable.workspaceId, input.workspaceId),
              eq(priceListTable.currency, currency),
              eq(priceListTable.isDefault, true),
            ),
          )
          .for("update")
      )[0];
    let list = await find();
    if (!list && breaks.length > 0) {
      // "Standard USD", or "Standard USD 2" when a list has that name.
      for (let n = 1; !list && n <= 20; n += 1) {
        await tx
          .insert(priceListTable)
          .values({
            workspaceId: input.workspaceId,
            name: `Standard ${currency}${n > 1 ? ` ${n}` : ""}`,
            currency,
            isDefault: true,
            createdBy: input.userId,
          })
          .onConflictDoNothing();
        list = await find();
      }
    }
    if (!list) return null;
    await writeBreaks(tx, {
      list,
      itemId: input.itemId,
      userId: input.userId,
      breaks,
    });
    return list.id;
  });
  if (priceListId) await changed(input.workspaceId, priceListId);
}

/** Every list that prices the item, the default ones first. */
export async function itemPrices(workspaceId: string, itemId: string) {
  const [[item], rows, profile] = await Promise.all([
    db
      .select({ id: itemTable.id })
      .from(itemTable)
      .where(
        and(eq(itemTable.id, itemId), eq(itemTable.workspaceId, workspaceId)),
      )
      .limit(1),
    db
      .select({
        list: {
          id: priceListTable.id,
          name: priceListTable.name,
          currency: priceListTable.currency,
          isDefault: priceListTable.isDefault,
          customerType: priceListTable.customerType,
          validFrom: priceListTable.validFrom,
          validTo: priceListTable.validTo,
          active: priceListTable.active,
        },
        minQuantity: priceListItemTable.minQuantity,
        unitPrice: priceListItemTable.unitPrice,
      })
      .from(priceListItemTable)
      .innerJoin(
        priceListTable,
        eq(priceListTable.id, priceListItemTable.priceListId),
      )
      .where(
        and(
          eq(priceListItemTable.workspaceId, workspaceId),
          eq(priceListItemTable.itemId, itemId),
        ),
      )
      .orderBy(
        desc(priceListTable.isDefault),
        asc(sql`lower(${priceListTable.name})`),
      ),
    loadCompanyProfile(db, workspaceId),
  ]);
  if (!item) throw new HTTPException(404, { message: ITEM_NOT_FOUND });
  const lists = [
    ...new Map(rows.map((row) => [row.list.id, row.list])).values(),
  ];
  return {
    currency: profile.currency,
    priceLists: lists.map((list) => ({
      ...list,
      breaks: shapeBreaks(rows.filter((row) => row.list.id === list.id)),
    })),
  };
}

/** What this customer pays today for a quantity of an item. */
export async function customerPrice(
  workspaceId: string,
  customerId: string,
  query: { itemId: string; quantity: string; currency?: string },
) {
  if (
    !isDecimalString(query.quantity) ||
    compareDecimal(query.quantity, "0") <= 0
  ) {
    bad("quantity: a number above 0");
  }
  const customer = await loadCustomer(db, workspaceId, customerId);
  const currency = query.currency
    ? cleanCurrency(query.currency)
    : customer.currency;
  const [prices, parts] = await Promise.all([
    pricesFor(db, {
      workspaceId,
      customer,
      currency,
      onDate: await workspaceToday(workspaceId),
      lines: [{ key: "line", itemId: query.itemId, quantity: query.quantity }],
    }),
    customerPartNumbers(db, customerId, [query.itemId]),
  ]);
  const price = prices.get("line") ?? null;
  return {
    currency,
    unitPrice: price?.unitPrice ?? null,
    source: price?.source ?? null,
    customerPartNumber: parts.get(query.itemId)?.partNumber ?? null,
  };
}

/** A new revision starts with the prices of the one it came from. */
export async function copyItemPrices(
  tx: Pick<Transaction, "execute">,
  fromItemId: string,
  toItemId: string,
): Promise<void> {
  await tx.execute(sql`
    insert into ${priceListItemTable} (id, workspace_id, price_list_id, item_id, min_quantity, unit_price, updated_by)
    select gen_random_uuid()::text, workspace_id, price_list_id, ${toItemId}, min_quantity, unit_price, updated_by
    from ${priceListItemTable} where item_id = ${fromItemId}
    on conflict do nothing`);
}

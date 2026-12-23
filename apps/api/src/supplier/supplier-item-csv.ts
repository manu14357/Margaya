import { compareDecimal, roundDecimal } from "@margaya/apps";
import { and, eq, gt, inArray, ne, sql } from "drizzle-orm";
import db from "../database";
import {
  itemTable,
  recordEventTable,
  supplierItemPriceTable,
  supplierItemTable,
  supplierTable,
  unitTable,
} from "../database/schema";
import { unitFactor } from "../inventory/catalog";
import { publishPurchasingChange, recordEvent } from "../purchasing/platform";
import { SUPPLIER_RECORD_TYPE } from "../purchasing/types";
import {
  type CellProblem,
  type CheckedRow,
  CodedError,
  cellProblem,
  type ImportAction,
  type ImportColumn,
  parseImportTable,
  type RecordImportDefinition,
  type RecordImportReport,
  runRecordImport,
  thrownProblem,
} from "../record-import";
import type { Transaction } from "../utils/posting";
import { cleanCurrency, cleanLine, isForeignKeyViolation } from "./clean";
import type { ImportMode } from "./csv";
import { loadSupplier, type SupplierRow } from "./lookup";
import {
  cleanNumber,
  FACTOR,
  PRICE,
  priceKey,
  QUANTITY,
  rethrowPreferred,
} from "./supplier-items";
import { lockSupplier } from "./suppliers";
import {
  MAX_ITEM_IMPORT_ROWS,
  MAX_LEAD_TIME_DAYS,
  MAX_PRICE_BREAKS,
  MAX_SHORT_TEXT,
  MAX_SUPPLIER_ITEMS,
} from "./types";

// A supplier's items and prices from a CSV file: the columns of the export,
// one row per price break, every row naming its item. The first row of an
// item says how the supplier sells it; the other rows repeat that or leave
// it blank. Prices reach the report, the history and events as counts only.

export const COLUMNS = [
  { key: "item_number", aliases: ["item", "number"] },
  { key: "item_revision", aliases: ["revision"] },
  // Not used; known so that the export's own file has no ignored column.
  { key: "item_name", aliases: ["name"] },
  {
    key: "supplier_part_number",
    aliases: ["part_number", "supplier_part", "their_part_number"],
  },
  { key: "purchase_unit", aliases: ["unit"] },
  {
    key: "units_per_purchase_unit",
    aliases: ["conversion_factor", "pack_size"],
  },
  { key: "item_unit" },
  { key: "min_order_quantity", aliases: ["minimum_order", "moq"] },
  { key: "order_multiple" },
  { key: "lead_time_days", aliases: ["lead_time"] },
  { key: "preferred", yesNo: true },
  { key: "active", yesNo: true },
  { key: "from_quantity", aliases: ["min_quantity", "quantity"] },
  { key: "unit_price", aliases: ["price"] },
  { key: "currency" },
  { key: "valid_from" },
] as const satisfies readonly ImportColumn<string>[];
type Column = (typeof COLUMNS)[number]["key"];
type Cells = Record<Column, string>;

/** What describes the item, so every row of an item must agree on it. */
const SHARED_COLUMNS = [
  "supplier_part_number",
  "purchase_unit",
  "units_per_purchase_unit",
  "item_unit",
  "min_order_quantity",
  "order_multiple",
  "lead_time_days",
  "preferred",
  "active",
] as const satisfies readonly Column[];

/** Items listed as different; the counts cover the rest. */
const MAX_LISTED = 200;

const YES = new Set(["true", "yes", "y", "1"]);
const NO = new Set(["false", "no", "n", "0"]);

type LinkRow = typeof supplierItemTable.$inferSelect;
type PriceRow = typeof supplierItemPriceTable.$inferSelect;
type Link = LinkRow & { prices: Map<string, PriceRow> };
type Item = {
  id: string;
  number: string;
  revision: string;
  name: string;
  unitId: string;
  unitCode: string;
  current: boolean;
};

type Fields = Partial<
  Pick<
    LinkRow,
    | "supplierPartNumber"
    | "purchaseUnitId"
    | "conversionFactor"
    | "minOrderQuantity"
    | "orderMultiple"
    | "leadTimeDays"
    | "preferred"
    | "active"
  >
>;
type Price = {
  minQuantity: string;
  unitPrice: string;
  currency: string;
  /** Null when the file doesn't say; a saved date then stays. */
  validFrom: string | null;
};

/** One item of the file: its first row, and what the file changes on it. */
type Group = {
  item: Item;
  /** Null when the item is new to the supplier's list. */
  link: Link | null;
  first: Cells;
  action: ImportAction;
  /** The fields that differ from what is saved. */
  fields: string[];
  prices: Set<string>;
  newPrices: number;
  changedPrices: number;
  /** Old and new values of the prices the file changes, for the preview. */
  priceChanges: PriceChange[];
  leadTime: { from: number | null; to: number | null } | null;
};
type PriceChange = {
  minQuantity: string;
  currency: string;
  from: string | null;
  to: string;
};
/** Price changes listed per item; the counts cover the rest. */
const MAX_PRICE_CHANGES = 20;
/** Only what is to be written: `fields` on the item's first row. */
type Row = { group: Group; fields: Fields; price: Price | null };

type Context = {
  workspaceId: string;
  supplier: SupplierRow;
  items: Map<string, Item[]>;
  links: Map<string, Link>;
  byPartNumber: Map<string, Item[]>;
  units: Map<string, { id: string; code: string }>;
  /** Items that have another preferred supplier, to that one's name. */
  preferredElsewhere: Map<string, string>;
  factors: Map<string, Promise<string | null>>;
  groups: Map<string, Group>;
  /** How many of the groups are new to the list. */
  added: number;
};

export type SupplierItemImportReport = RecordImportReport & {
  existing: ImportMode;
  /** Send back with the import, so later edits are noticed. */
  checkedAt: string;
  /** The same counts by item; a file has a row per price break. */
  items: { create: number; update: number; skip: number };
  /** Items on the list the file differs from, and how. */
  differences: {
    number: string;
    revision: string;
    name: string;
    fields: string[];
    newPrices: number;
    changedPrices: number;
    /** The lead time before and after, when the file changes it. */
    leadTime: { from: number | null; to: number | null } | null;
    priceChanges: PriceChange[];
  }[];
  /** Saved price breaks the file leaves out, of the items it has. */
  keptPrices: number;
};

const token = (raw: string) => raw.replace(/\s+/g, " ").trim().toLowerCase();
const labelOf = (item: Pick<Item, "number" | "revision">) =>
  item.revision ? `${item.number} ${item.revision}` : item.number;

function chunks<Value>(values: readonly Value[], size = 1_000): Value[][] {
  const out: Value[][] = [];
  for (let index = 0; index < values.length; index += size) {
    out.push(values.slice(index, index + size));
  }
  return out;
}

function push<Value>(map: Map<string, Value[]>, key: string, value: Value) {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

const itemColumns = {
  id: itemTable.id,
  number: itemTable.number,
  revision: itemTable.revision,
  name: itemTable.name,
  unitId: itemTable.unitId,
  unitCode: unitTable.code,
  current: itemTable.isCurrentRevision,
};

async function loadContext(input: {
  workspaceId: string;
  supplierId: string;
  numbers: string[];
}): Promise<Context> {
  const { workspaceId, supplierId } = input;
  const [supplier, units, linked, prices] = await Promise.all([
    loadSupplier(db, workspaceId, supplierId),
    db
      .select({ id: unitTable.id, code: unitTable.code })
      .from(unitTable)
      .where(eq(unitTable.workspaceId, workspaceId)),
    db
      .select({ link: supplierItemTable, item: itemColumns })
      .from(supplierItemTable)
      .innerJoin(itemTable, eq(itemTable.id, supplierItemTable.itemId))
      .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
      .where(eq(supplierItemTable.supplierId, supplierId)),
    db
      .select({ price: supplierItemPriceTable })
      .from(supplierItemPriceTable)
      .innerJoin(
        supplierItemTable,
        eq(supplierItemTable.id, supplierItemPriceTable.supplierItemId),
      )
      .where(eq(supplierItemTable.supplierId, supplierId)),
  ]);
  const links = new Map<string, Link>();
  const byLinkId = new Map<string, Link>();
  const byPartNumber = new Map<string, Item[]>();
  for (const { link, item } of linked) {
    const entry: Link = { ...link, prices: new Map() };
    links.set(item.id, entry);
    byLinkId.set(link.id, entry);
    if (link.supplierPartNumber) {
      push(byPartNumber, token(link.supplierPartNumber), item);
    }
  }
  for (const { price } of prices) {
    byLinkId.get(price.supplierItemId)?.prices.set(priceKey(price), price);
  }

  const items = new Map<string, Item[]>();
  const itemIds = new Set(links.keys());
  for (const numbers of chunks(input.numbers)) {
    const found = await db
      .select(itemColumns)
      .from(itemTable)
      .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
      .where(
        and(
          eq(itemTable.workspaceId, workspaceId),
          inArray(sql`lower(${itemTable.number})`, numbers),
        ),
      );
    for (const item of found) {
      push(items, token(item.number), item);
      itemIds.add(item.id);
    }
  }
  const preferredElsewhere = new Map<string, string>();
  for (const ids of chunks([...itemIds])) {
    const others = await db
      .select({ itemId: supplierItemTable.itemId, name: supplierTable.name })
      .from(supplierItemTable)
      .innerJoin(
        supplierTable,
        eq(supplierTable.id, supplierItemTable.supplierId),
      )
      .where(
        and(
          inArray(supplierItemTable.itemId, ids),
          eq(supplierItemTable.preferred, true),
          ne(supplierItemTable.supplierId, supplierId),
        ),
      );
    for (const { itemId, name } of others) preferredElsewhere.set(itemId, name);
  }
  return {
    workspaceId,
    supplier,
    items,
    links,
    byPartNumber,
    units: new Map(units.map((unit) => [token(unit.code), unit])),
    preferredElsewhere,
    factors: new Map(),
    groups: new Map(),
    added: 0,
  };
}

/** The item a row is about: by our number, else by their part number. */
function findItem(
  cells: Cells,
  context: Context,
  present: ReadonlySet<Column>,
): Item | CellProblem {
  const number = cells.item_number;
  if (!number) {
    const part = cells.supplier_part_number;
    if (!part) {
      return cellProblem("item_number", "required");
    }
    const found = context.byPartNumber.get(token(part)) ?? [];
    if (found.length === 1 && found[0]) return found[0];
    return cellProblem(
      "supplier_part_number",
      found.length === 0 ? "part_number_unknown" : "part_number_ambiguous",
      { value: part, count: found.length },
    );
  }
  const all = context.items.get(token(number)) ?? [];
  if (all.length === 0) {
    return cellProblem("item_number", "item_number_unknown", {
      value: number,
    });
  }
  const revision = cells.item_revision;
  let found = all.filter((item) => token(item.revision) === token(revision));
  // The export writes the first revision as a blank. A file without the
  // column, or a blank that fits no revision, means the current one.
  if (!revision && (found.length === 0 || !present.has("item_revision"))) {
    found = all.filter((item) => item.current);
  }
  if (found.length === 0) {
    return revision
      ? cellProblem("item_revision", "revision_unknown", { number, revision })
      : cellProblem("item_revision", "revision_no_current", { number });
  }
  // A part and a consumable may share a number: the one on the list wins.
  if (found.length > 1) {
    const listed = found.filter((item) => context.links.has(item.id));
    if (listed.length === 1) found = listed;
  }
  const [item] = found;
  if (!item || found.length > 1) {
    return cellProblem("item_number", "item_ambiguous", { number });
  }
  return item;
}

function reader(problems: CellProblem[]) {
  return <Value>(column: Column, run: () => Value): Value | undefined => {
    try {
      return run();
    } catch (error) {
      problems.push(thrownProblem(column, error));
      return undefined;
    }
  };
}

function factorBetween(context: Context, from: string, to: string) {
  const key = `${from} ${to}`;
  let factor = context.factors.get(key);
  if (!factor) {
    factor = unitFactor(db, context.workspaceId, from, to);
    context.factors.set(key, factor);
  }
  return factor;
}

/**
 * The unit the supplier sells in and how many of the item's own unit it
 * holds, as far as the row says; with the same rules as the item's dialog.
 */
async function readUnit(
  cells: Cells,
  context: Context,
  item: Item,
  link: Link | null,
  problems: CellProblem[],
): Promise<Pick<Fields, "purchaseUnitId" | "conversionFactor">> {
  if (cells.item_unit && token(cells.item_unit) !== token(item.unitCode)) {
    problems.push(
      cellProblem("item_unit", "kept_in_other_unit", {
        item: labelOf(item),
        unit: item.unitCode,
        typed: cells.item_unit,
      }),
    );
  }
  if (!cells.purchase_unit && !cells.units_per_purchase_unit) return {};
  const given = cells.units_per_purchase_unit
    ? reader(problems)("units_per_purchase_unit", () =>
        cleanNumber(
          cells.units_per_purchase_unit,
          "units_per_purchase_unit",
          FACTOR,
        ),
      )
    : null;
  if (given === undefined) return {};
  let unitId = link?.purchaseUnitId ?? null;
  if (cells.purchase_unit) {
    const unit = context.units.get(token(cells.purchase_unit));
    if (!unit) {
      problems.push(
        cellProblem("purchase_unit", "not_found", {
          value: cells.purchase_unit,
        }),
      );
      return {};
    }
    unitId = unit.id === item.unitId ? null : unit.id;
  }
  if (!unitId) {
    if (given && compareDecimal(given, "1", 12) !== 0) {
      problems.push(
        cellProblem("units_per_purchase_unit", "purchase_unit_needed", {
          quantity: cells.units_per_purchase_unit,
          unit: item.unitCode,
        }),
      );
      return {};
    }
    return { purchaseUnitId: null, conversionFactor: "1" };
  }
  const factor =
    given ??
    (link && link.purchaseUnitId === unitId
      ? link.conversionFactor
      : await factorBetween(context, unitId, item.unitId));
  if (!factor) {
    problems.push(
      cellProblem("units_per_purchase_unit", "units_held_needed", {
        unit: item.unitCode,
        purchaseUnit: cells.purchase_unit,
      }),
    );
    return {};
  }
  return { purchaseUnitId: unitId, conversionFactor: factor };
}

/** The item fields a row gives; a blank cell gives none. */
async function readFields(
  cells: Cells,
  context: Context,
  item: Item,
  link: Link | null,
  problems: CellProblem[],
): Promise<Fields> {
  const attempt = reader(problems);
  const fields: Fields = await readUnit(cells, context, item, link, problems);
  const part = attempt("supplier_part_number", () =>
    cleanLine(
      cells.supplier_part_number,
      "supplier_part_number",
      MAX_SHORT_TEXT,
    ),
  );
  if (part) fields.supplierPartNumber = part;
  for (const [column, field] of [
    ["min_order_quantity", "minOrderQuantity"],
    ["order_multiple", "orderMultiple"],
  ] as const) {
    if (!cells[column]) continue;
    const value = attempt(column, () =>
      cleanNumber(cells[column], column, QUANTITY),
    );
    if (value) fields[field] = value;
  }
  if (cells.lead_time_days) {
    const days = Number(cells.lead_time_days);
    if (Number.isInteger(days) && days >= 0 && days <= MAX_LEAD_TIME_DAYS) {
      fields.leadTimeDays = days;
    } else {
      problems.push(
        cellProblem("lead_time_days", "whole_number", {
          min: 0,
          max: MAX_LEAD_TIME_DAYS,
        }),
      );
    }
  }
  for (const column of ["preferred", "active"] as const) {
    if (!cells[column]) continue;
    const word = token(cells[column]);
    if (YES.has(word)) fields[column] = true;
    else if (NO.has(word)) fields[column] = false;
    else problems.push(cellProblem(column, "yes_no"));
  }
  return fields;
}

function isCalendarDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return (
    !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}

function readPrice(
  cells: Cells,
  context: Context,
  problems: CellProblem[],
): Price | null {
  if (!cells.unit_price) {
    // A currency alone says nothing: many files have it on every row.
    const orphan = (["from_quantity", "valid_from"] as const).find(
      (column) => cells[column],
    );
    if (orphan) {
      problems.push(
        cellProblem("unit_price", "price_missing", { name: orphan }),
      );
    }
    return null;
  }
  const attempt = reader(problems);
  const unitPrice = attempt("unit_price", () =>
    cleanNumber(cells.unit_price, "unit_price", PRICE),
  );
  const minQuantity = attempt("from_quantity", () =>
    cleanNumber(cells.from_quantity || "1", "from_quantity", QUANTITY),
  );
  const currency = attempt("currency", () =>
    cleanCurrency(cells.currency || context.supplier.currency),
  );
  const validFrom = cells.valid_from || null;
  if (validFrom && !isCalendarDate(validFrom)) {
    problems.push(cellProblem("valid_from", "not_date"));
  }
  if (!unitPrice || !minQuantity || !currency) return null;
  return { minQuantity, unitPrice, currency, validFrom };
}

const DECIMAL_FIELDS: Partial<Record<keyof Fields, number>> = {
  conversionFactor: 12,
  minOrderQuantity: 6,
  orderMultiple: 6,
};

/** The given fields that say something else than what is saved. */
function changedFields(fields: Fields, link: Link): Fields {
  const changed = (Object.keys(fields) as (keyof Fields)[]).filter((key) => {
    const value = fields[key] ?? null;
    const saved = link[key] ?? null;
    const scale = DECIMAL_FIELDS[key];
    if (scale && value !== null && saved !== null) {
      return compareDecimal(String(value), String(saved), scale) !== 0;
    }
    return value !== saved;
  });
  return Object.fromEntries(changed.map((key) => [key, fields[key]]));
}

const priceDiffers = (price: Price, saved: PriceRow) =>
  compareDecimal(price.unitPrice, saved.unitPrice) !== 0 ||
  (price.validFrom !== null && price.validFrom !== saved.validFrom);

/** Changes a file may not make, because someone would not see them. */
function refuseChanges(
  fields: Fields,
  { item, link }: Group,
  context: Context,
  problems: CellProblem[],
) {
  const unitChanged = "purchaseUnitId" in fields;
  if (
    link &&
    link.prices.size > 0 &&
    (unitChanged || "conversionFactor" in fields)
  ) {
    problems.push(
      cellProblem(
        unitChanged ? "purchase_unit" : "units_per_purchase_unit",
        "unit_has_prices",
        { item: labelOf(item) },
      ),
    );
  }
  const other = context.preferredElsewhere.get(item.id);
  if (fields.preferred && other) {
    problems.push(
      cellProblem("preferred", "preferred_elsewhere", {
        supplier: other,
        item: labelOf(item),
      }),
    );
  }
}

/** Starts an item's group from its first row; answers the fields to write. */
async function startGroup(
  cells: Cells,
  item: Item,
  context: Context,
  problems: CellProblem[],
): Promise<{ group: Group; fields: Fields }> {
  const link = context.links.get(item.id) ?? null;
  const given = await readFields(cells, context, item, link, problems);
  const fields = link ? changedFields(given, link) : given;
  const group: Group = {
    item,
    link,
    first: cells,
    action: link ? "skip" : "create",
    fields: link ? Object.keys(fields) : [],
    prices: new Set(),
    newPrices: 0,
    changedPrices: 0,
    priceChanges: [],
    leadTime:
      link && "leadTimeDays" in fields
        ? { from: link.leadTimeDays, to: fields.leadTimeDays ?? null }
        : null,
  };
  context.groups.set(item.id, group);
  refuseChanges(fields, group, context, problems);
  if (!link) {
    context.added += 1;
    if (context.links.size + context.added > MAX_SUPPLIER_ITEMS) {
      problems.push(
        cellProblem(null, "too_many_items", { max: MAX_SUPPLIER_ITEMS }),
      );
    }
  }
  return { group, fields };
}

/** A row's price, or null when it has none or says what is saved already. */
function priceToWrite(
  cells: Cells,
  { item, link, prices, ...group }: Group,
  context: Context,
  problems: CellProblem[],
): { price: Price | null; change: "new" | "changed" | null } {
  const price = readPrice(cells, context, problems);
  if (!price) return { price: null, change: null };
  const key = priceKey(price);
  if (prices.has(key)) {
    problems.push(
      cellProblem("from_quantity", "quantity_repeated", {
        item: labelOf(item),
        currency: price.currency,
      }),
    );
  }
  prices.add(key);
  const saved = link?.prices.get(key);
  if (saved) {
    return priceDiffers(price, saved)
      ? { price, change: "changed" }
      : { price: null, change: null };
  }
  if ((link?.prices.size ?? 0) + group.newPrices + 1 > MAX_PRICE_BREAKS) {
    problems.push(
      cellProblem("from_quantity", "too_many_price_breaks", {
        item: labelOf(item),
        max: MAX_PRICE_BREAKS,
      }),
    );
  }
  return { price, change: "new" };
}

async function checkRow(
  cells: Cells,
  context: Context,
  present: ReadonlySet<Column>,
  mode: ImportMode,
) {
  const item = findItem(cells, context, present);
  if (!("id" in item)) return { ok: false as const, problems: [item] };
  const problems: CellProblem[] = [];
  let group = context.groups.get(item.id);
  let fields: Fields = {};
  if (group) {
    for (const column of SHARED_COLUMNS) {
      const value = cells[column];
      const first = group.first[column];
      if (!value || token(value) === token(first)) continue;
      problems.push(
        cellProblem(column, "rows_disagree", { item: labelOf(item) }),
      );
    }
  } else {
    ({ group, fields } = await startGroup(cells, item, context, problems));
  }
  const { price, change } = priceToWrite(cells, group, context, problems);
  if (change === "new") group.newPrices += 1;
  if (change === "changed") group.changedPrices += 1;
  if (price && change && group.priceChanges.length < MAX_PRICE_CHANGES) {
    const from = group.link?.prices.get(priceKey(price))?.unitPrice;
    group.priceChanges.push({
      minQuantity: roundDecimal(price.minQuantity),
      currency: price.currency,
      from: from ? roundDecimal(from) : null,
      to: roundDecimal(price.unitPrice),
    });
  }

  const value: Row = { group, fields, price };
  // Left alone, so its cells need not be valid either.
  if (group.link && mode === "skip") {
    return { ok: true as const, action: "skip" as const, value };
  }
  if (problems.length > 0) return { ok: false as const, problems };
  if (!group.link) {
    return { ok: true as const, action: "create" as const, value };
  }
  if (price === null && Object.keys(fields).length === 0) {
    return { ok: true as const, action: "skip" as const, value };
  }
  group.action = "update";
  return { ok: true as const, action: "update" as const, value };
}

const stale = () =>
  new CodedError("list_changed_since_check", {}, undefined, 409);

// "updated" is the supplier itself: blank currencies were read as its own.
const ITEM_ACTIONS = [
  "updated",
  "item_added",
  "item_updated",
  "item_removed",
  "items_imported",
  "prices_changed",
  "price_saved",
];

async function databaseTime(): Promise<Date> {
  const { rows } = await db.execute<{ now: string }>(
    sql`select floor(extract(epoch from clock_timestamp()) * 1000)::text as now`,
  );
  return new Date(Number(rows[0]?.now));
}

/**
 * Locks the supplier and the file's items, and refuses when anything the
 * file was compared with has changed since.
 */
async function lockUnchanged(
  tx: Transaction,
  context: Context,
  itemIds: string[],
  checkedAt: Date,
) {
  const { workspaceId, supplier } = context;
  await lockSupplier(tx, workspaceId, supplier.id);
  // Orders and quotes save prices without the supplier's lock, item by item
  // in the order of their ids: take them the same way.
  for (const ids of chunks([...itemIds].sort())) {
    const rows = await tx
      .select({
        id: supplierItemTable.id,
        itemId: supplierItemTable.itemId,
      })
      .from(supplierItemTable)
      .where(
        and(
          eq(supplierItemTable.supplierId, supplier.id),
          inArray(supplierItemTable.itemId, ids),
        ),
      )
      .orderBy(sql`${supplierItemTable.itemId} collate "C"`)
      .for("update");
    const byItem = new Map(rows.map((row) => [row.itemId, row]));
    for (const id of ids) {
      if (byItem.get(id)?.id !== context.links.get(id)?.id) throw stale();
    }
  }
  // Everything that changes a supplier's items or prices writes history, on
  // the database's clock, which `checkedAt` is read from too.
  const [event] = await tx
    .select({ id: recordEventTable.id })
    .from(recordEventTable)
    .where(
      and(
        eq(recordEventTable.workspaceId, workspaceId),
        eq(recordEventTable.recordType, SUPPLIER_RECORD_TYPE),
        eq(recordEventTable.recordId, supplier.id),
        inArray(recordEventTable.action, ITEM_ACTIONS),
        gt(recordEventTable.createdAt, checkedAt),
      ),
    )
    .limit(1);
  if (event) throw stale();
}

type Entry = { group: Group; fields: Fields; prices: Price[] };

async function writeEntries(
  tx: Transaction,
  entries: Entry[],
  context: Context,
  userId: string,
) {
  const { workspaceId, supplier } = context;
  const now = new Date();
  const linkIds = new Map<string, string>();
  for (const { group, fields } of entries) {
    if (!group.link) continue;
    linkIds.set(group.item.id, group.link.id);
    if (Object.keys(fields).length === 0) continue;
    await tx
      .update(supplierItemTable)
      .set({ ...fields, updatedAt: now })
      .where(eq(supplierItemTable.id, group.link.id));
  }
  for (const part of chunks(entries.filter(({ group }) => !group.link))) {
    const inserted = await tx
      .insert(supplierItemTable)
      .values(
        part.map(({ group, fields }) => ({
          ...fields,
          workspaceId,
          supplierId: supplier.id,
          itemId: group.item.id,
        })),
      )
      .returning({
        id: supplierItemTable.id,
        itemId: supplierItemTable.itemId,
      });
    for (const row of inserted) linkIds.set(row.itemId, row.id);
  }
  const added: (typeof supplierItemPriceTable.$inferInsert)[] = [];
  for (const { group, prices } of entries) {
    for (const price of prices) {
      const saved = group.link?.prices.get(priceKey(price));
      const values = {
        unitPrice: price.unitPrice,
        validFrom: price.validFrom ?? saved?.validFrom ?? null,
        source: "manual" as const,
        sourceId: null,
        createdBy: userId,
      };
      if (saved) {
        await tx
          .update(supplierItemPriceTable)
          .set({ ...values, updatedAt: now })
          .where(eq(supplierItemPriceTable.id, saved.id));
      } else {
        added.push({
          ...values,
          workspaceId,
          supplierItemId: linkIds.get(group.item.id) ?? "",
          minQuantity: price.minQuantity,
          currency: price.currency,
        });
      }
    }
  }
  for (const part of chunks(added)) {
    await tx.insert(supplierItemPriceTable).values(part);
  }
}

async function commitRows(input: {
  rows: CheckedRow<Row>[];
  context: Context;
  userId: string;
  checkedAt: Date;
}) {
  const { context, userId } = input;
  const { workspaceId, supplier } = context;
  const byItem = new Map<string, Entry>();
  for (const { value } of input.rows) {
    const { group, fields, price } = value;
    const entry = byItem.get(group.item.id) ?? {
      group,
      fields: {},
      prices: [],
    };
    Object.assign(entry.fields, fields);
    if (price) entry.prices.push(price);
    byItem.set(group.item.id, entry);
  }
  const entries = [...byItem.values()];
  const created = entries.filter(({ group }) => !group.link).length;
  const updated = entries.length - created;
  if (entries.length === 0) return { created, updated };
  try {
    await db.transaction(async (tx) => {
      await lockUnchanged(tx, context, [...byItem.keys()], input.checkedAt);
      await writeEntries(tx, entries, context, userId);
      // How many, never the prices.
      await recordEvent(tx, {
        workspaceId,
        recordType: SUPPLIER_RECORD_TYPE,
        recordId: supplier.id,
        action: "items_imported",
        actorId: userId,
        changes: {
          added: created,
          updated,
          prices: entries.reduce((sum, { prices }) => sum + prices.length, 0),
        },
      });
    });
  } catch (error) {
    // An item or a unit was deleted between the check and the write.
    if (isForeignKeyViolation(error)) throw stale();
    rethrowPreferred(error);
  }
  await publishPurchasingChange({
    workspaceId,
    recordType: SUPPLIER_RECORD_TYPE,
    recordId: supplier.id,
  });
  return { created, updated };
}

/** Counts by item and what differs, once every row was read. */
function summarize(groups: Iterable<Group>) {
  const items = { create: 0, update: 0, skip: 0 };
  const differences: SupplierItemImportReport["differences"] = [];
  let keptPrices = 0;
  for (const group of groups) {
    const { item, link, fields, newPrices, changedPrices, priceChanges } =
      group;
    items[group.action] += 1;
    if (!link) continue;
    if (
      fields.length + newPrices + changedPrices > 0 &&
      differences.length < MAX_LISTED
    ) {
      const { number, revision, name } = item;
      differences.push({
        number,
        revision,
        name,
        fields,
        newPrices,
        changedPrices,
        leadTime: group.leadTime,
        priceChanges,
      });
    }
    if (group.prices.size > 0) {
      for (const key of link.prices.keys()) {
        if (!group.prices.has(key)) keptPrices += 1;
      }
    }
  }
  return { items, differences, keptPrices };
}

/**
 * Adds a supplier's items and price breaks from a CSV file. Items already on
 * the list are left alone unless `existing` is "update"; then the fields and
 * price breaks the file gives are written, and what it leaves out stays.
 * Only for people who see prices: the report tells which ones differ.
 */
export async function importSupplierItems(input: {
  workspaceId: string;
  supplierId: string;
  userId: string;
  csv: string;
  dryRun?: boolean;
  existing?: ImportMode;
  checkedAt?: string;
}): Promise<SupplierItemImportReport> {
  const { workspaceId, supplierId, userId, csv } = input;
  // A supplier that isn't there is a 404, not a problem in the file.
  await loadSupplier(db, workspaceId, supplierId);
  const existing = input.existing ?? "skip";
  const now = await databaseTime();
  const asked = input.checkedAt ? new Date(input.checkedAt) : now;
  // A time ahead of the clock would switch the check off.
  const checkedAt = asked < now ? asked : now;
  const groups: Group[] = [];
  const definition: RecordImportDefinition<Column, Row, Context> = {
    columns: COLUMNS,
    maxRows: MAX_ITEM_IMPORT_ROWS,
    prepare: () => {
      const { rows } = parseImportTable(csv, COLUMNS, MAX_ITEM_IMPORT_ROWS);
      const numbers = new Set(
        rows.map(({ cells }) => token(cells.item_number)),
      );
      numbers.delete("");
      return loadContext({ workspaceId, supplierId, numbers: [...numbers] });
    },
    check: async (cells, context, present) => {
      const before = context.groups.size;
      const result = await checkRow(cells, context, present, existing);
      if (context.groups.size > before) {
        const started = [...context.groups.values()].at(-1);
        if (started) groups.push(started);
      }
      return result;
    },
    commit: (rows, context) => commitRows({ rows, context, userId, checkedAt }),
  };
  const report = await runRecordImport(definition, input);
  return {
    ...report,
    existing,
    checkedAt: now.toISOString(),
    ...summarize(groups),
  };
}

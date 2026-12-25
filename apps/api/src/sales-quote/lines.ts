import {
  compareDecimal,
  divideDecimal,
  isDecimalString,
  roundDecimal,
} from "@margaya/apps";
import { and, desc, eq, inArray } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  type ConfigurationRow,
  changesPrice,
  configurationOf,
  configuredPrice,
} from "../configurator/uses";
import { currencyDecimals } from "../costing/money";
import {
  type CustomerRow,
  customerPartNumbers,
  pricesFor,
} from "../customer/service";
import {
  itemCostRollupTable,
  type SalesLineKind,
  salesQuoteBreakTable,
  salesReasonTable,
  unitTable,
} from "../database/schema";
import { MARKUP_PRICE } from "../finance/pricing-math";
import { taxForLine } from "../finance/tax-codes";
import {
  type Executor,
  loadStockItems,
  type StockItem,
  stockItemLabel,
} from "../inventory/catalog";
import { checkedPrice } from "../purchase-order/lines";
import { isLineTooLarge } from "../sales/money";
import { salesRuleProblems } from "../sales/rules";
import { assertNotTooLarge, assertQuantityFitsUnit } from "../unit/service";
import type { PostingProblem, Transaction } from "../utils/posting";
import { itemCostsIn } from "../work-order-cost/estimate";
import type { QuoteLineRow } from "./core";
import { MANUAL_PRICE, MAX_BREAKS } from "./types";

// What a typed quote line becomes before it is saved. Quantities are in the
// item's own unit. A price somebody typed stays; a price that came from a
// price list follows the quantity.

export type QuoteBreakInput = {
  /** The quantity it changes; a new one when left out. */
  id?: string;
  quantity: string;
  /**
   * Text: typed by hand. Null: the price list's. Left out: a new quantity
   * takes the price list's, a known one keeps a typed price and looks up a
   * listed one again.
   */
  unitPrice?: string | null;
  discountPercent?: string;
  leadTimeDays?: number | null;
};

export type QuoteLineInput = {
  kind?: SalesLineKind;
  itemId?: string | null;
  /** Required without an item; the item's name by default. */
  description?: string | null;
  /** The customer's own number for the item when left out. */
  customerPartNumber?: string | null;
  /** Only without an item; an item is sold in its own unit. */
  unitId?: string | null;
  noQuote?: boolean;
  noQuoteReasonId?: string | null;
  /** What one costs us. Null or left out: the item's cost. */
  unitCost?: string | null;
  /** Printed for the customer. */
  note?: string | null;
  internalNote?: string | null;
  /** A sales tax code; null clears it, left out keeps it. */
  taxCodeId?: string | null;
  breaks?: readonly QuoteBreakInput[];
};

export type PreparedBreak = {
  id?: string;
  quantity: string;
  unitPrice: string;
  discountPercent: string;
  leadTimeDays: number | null;
  priceSource: string | null;
  // Pricing rule trace; cost fields cleared when they no longer hold.
  pricingRuleId?: string | null;
  priceTrace?: string | null;
  unitCost?: string | null;
  costBreakdown?: {
    material: string;
    operations: string;
    outside: string;
  } | null;
};
export type PreparedQuoteLine = {
  kind: SalesLineKind;
  itemId: string | null;
  description: string;
  customerPartNumber: string | null;
  unitId: string | null;
  noQuote: boolean;
  noQuoteReasonId: string | null;
  unitCost: string | null;
  note: string | null;
  internalNote: string | null;
  // Only when the input named a code; its rate is copied then.
  taxCodeId?: string | null;
  taxRate?: string | null;
  breaks: PreparedBreak[];
};

export type QuotePricing = {
  workspaceId: string;
  customer: CustomerRow;
  currency: string;
  /** Price lists valid on this day. */
  today: string;
};

function bad(message: string): never {
  throw new HTTPException(400, { message });
}

const text = (value: string | null | undefined) => value?.trim() || null;

function checkedQuantity(value: string, unit: StockItem | UnitRow | null) {
  assertNotTooLarge(value);
  if (!isDecimalString(value) || value.startsWith("-")) {
    bad("quantity: a number above zero");
  }
  const quantity = checkedPrice(value, "quantity");
  if (compareDecimal(quantity, "0") <= 0) bad("quantity: a number above zero");
  if (unit) assertQuantityFitsUnit(quantity, unitOf(unit));
  return quantity;
}

type UnitRow = { code: string; decimals: number };
const unitOf = (unit: StockItem | UnitRow): UnitRow =>
  "unitCode" in unit
    ? { code: unit.unitCode, decimals: unit.unitDecimals }
    : unit;

function checkedDiscount(value: string): string {
  if (!isDecimalString(value) || value.startsWith("-")) {
    bad("discountPercent: from 0 to 100");
  }
  const discount = roundDecimal(value, 3);
  if (compareDecimal(discount, "100") > 0) {
    bad("discountPercent: from 0 to 100");
  }
  return discount;
}

/**
 * What one of each item costs, in the quote's currency: its cost, else its
 * last estimate. Never sent to someone without cost:read.
 */
export async function costOfItems(
  executor: Executor,
  workspaceId: string,
  itemIds: readonly string[],
  currency: string,
): Promise<Map<string, string>> {
  const costs = await itemCostsIn(executor, workspaceId, itemIds, currency);
  const missing = itemIds.filter((id) => !costs.has(id));
  if (missing.length === 0) return costs;
  const estimates = await executor
    .selectDistinctOn([itemCostRollupTable.itemId], {
      itemId: itemCostRollupTable.itemId,
      total: itemCostRollupTable.totalMinor,
    })
    .from(itemCostRollupTable)
    .where(
      and(
        eq(itemCostRollupTable.workspaceId, workspaceId),
        inArray(itemCostRollupTable.itemId, missing),
        eq(itemCostRollupTable.currency, currency),
      ),
    )
    .orderBy(itemCostRollupTable.itemId, desc(itemCostRollupTable.ranAt));
  const minor = `1${"0".repeat(currencyDecimals(currency))}`;
  for (const row of estimates) {
    // Nothing in it was priced: that is not a cost of zero.
    if (compareDecimal(row.total, "0") <= 0) continue;
    costs.set(row.itemId, divideDecimal(row.total, minor));
  }
  return costs;
}

async function checkReason(
  executor: Executor,
  workspaceId: string,
  reasonId: string,
) {
  const [reason] = await executor
    .select({ id: salesReasonTable.id })
    .from(salesReasonTable)
    .where(
      and(
        eq(salesReasonTable.id, reasonId),
        eq(salesReasonTable.workspaceId, workspaceId),
        eq(salesReasonTable.kind, "no_quote"),
      ),
    )
    .limit(1);
  if (!reason) bad("noQuoteReasonId: reason not found");
}

async function loadUnit(
  executor: Executor,
  workspaceId: string,
  unitId: string,
): Promise<UnitRow> {
  const [unit] = await executor
    .select({ code: unitTable.code, decimals: unitTable.decimals })
    .from(unitTable)
    .where(
      and(eq(unitTable.id, unitId), eq(unitTable.workspaceId, workspaceId)),
    )
    .limit(1);
  if (!unit) bad("unitId: unit not found");
  return unit;
}

/**
 * What a quantity of a configured line costs: the list price with the
 * price rules added, kept like a typed price. Without a list price, or with
 * rules in another currency, nobody priced it yet.
 */
export function configuredBreakPrice(
  configuration: Pick<ConfigurationRow, "priceAdjustment" | "currency">,
  currency: string,
  listPrice: string | null | undefined,
) {
  const unitPrice = configuredPrice(configuration, currency, listPrice);
  return {
    unitPrice: unitPrice ?? "0",
    priceSource: unitPrice === null ? null : MANUAL_PRICE,
    pricingRuleId: null,
    priceTrace: null,
  };
}

/** The quantities of a line with their prices, smallest first. */
async function prepareBreaks(
  executor: Executor,
  pricing: QuotePricing,
  input: {
    itemId: string | null;
    unit: StockItem | UnitRow | null;
    breaks: readonly QuoteBreakInput[];
    known: readonly QuoteLineRow["breaks"][number][];
    /** The item changed: a kept price would be another item's. */
    freshItem: boolean;
    /** The line's own cost was typed, or cleared. */
    freshCost: boolean;
    /** The options chosen on the line; their rules change the price. */
    configuration: ConfigurationRow | null;
  },
): Promise<PreparedBreak[]> {
  if (input.breaks.length > MAX_BREAKS) {
    bad(`breaks: at most ${MAX_BREAKS} quantities`);
  }
  const known = new Map(input.known.map((row) => [row.id, row]));
  const rows = input.breaks.map((entry) => {
    const before = entry.id ? known.get(entry.id) : undefined;
    if (entry.id && !before) bad("breaks: not a quantity of this line");
    const quantity = checkedQuantity(entry.quantity, input.unit);
    // A price made from cost and markup stays like a typed one.
    const kept =
      before?.priceSource === MANUAL_PRICE ||
      before?.priceSource === MARKUP_PRICE;
    const typed =
      entry.unitPrice !== undefined
        ? entry.unitPrice
        : before && !input.freshItem && kept
          ? roundDecimal(before.unitPrice)
          : null;
    const keptSource =
      entry.unitPrice === undefined && before?.priceSource === MARKUP_PRICE
        ? MARKUP_PRICE
        : MANUAL_PRICE;
    // The cost rolled up for another quantity, or item, no longer holds, and
    // a cost typed on the line replaces it.
    const staleCost =
      input.freshItem ||
      input.freshCost ||
      (before !== undefined && compareDecimal(before.quantity, quantity) !== 0);
    return {
      id: before?.id,
      keptSource,
      ...(staleCost ? { unitCost: null, costBreakdown: null } : {}),
      quantity,
      typed: typed === null ? null : checkedPrice(typed, "unitPrice"),
      discountPercent: checkedDiscount(
        entry.discountPercent ?? before?.discountPercent ?? "0",
      ),
      leadTimeDays:
        entry.leadTimeDays !== undefined
          ? entry.leadTimeDays
          : (before?.leadTimeDays ?? null),
    };
  });
  const seen = new Set<string>();
  for (const { quantity } of rows) {
    if (seen.has(quantity)) bad(`breaks: ${quantity} is there twice`);
    seen.add(quantity);
  }
  const { itemId } = input;
  const listed = itemId
    ? await pricesFor(executor, {
        workspaceId: pricing.workspaceId,
        customer: pricing.customer,
        currency: pricing.currency,
        onDate: pricing.today,
        lines: rows.flatMap(({ quantity, typed }) =>
          typed === null ? [{ key: quantity, itemId, quantity }] : [],
        ),
      })
    : new Map<string, null>();
  const priced = rows
    .map(({ typed, keptSource, ...row }) => {
      const price = listed.get(row.quantity) ?? null;
      if (
        typed === null &&
        input.configuration &&
        changesPrice(input.configuration)
      ) {
        return {
          ...row,
          ...configuredBreakPrice(
            input.configuration,
            pricing.currency,
            price?.unitPrice,
          ),
        };
      }
      return {
        ...row,
        unitPrice: typed ?? price?.unitPrice ?? "0",
        // Null: nobody gave it a price yet.
        priceSource: typed !== null ? keptSource : (price?.source ?? null),
        // The pricing rule that set it, if any.
        pricingRuleId: typed !== null ? null : (price?.pricingRuleId ?? null),
        priceTrace: typed !== null ? null : (price?.priceTrace ?? null),
      };
    })
    .sort((a, b) => compareDecimal(a.quantity, b.quantity));
  if (priced.some(isLineTooLarge)) bad("The quote's total is too large");
  return priced;
}

/**
 * Checks a line and fills in what was left out; `current` is the saved line
 * it changes. Ids of another workspace are simply "not found". 400 with the
 * field's name.
 */
export async function prepareQuoteLine(
  executor: Executor,
  pricing: QuotePricing,
  input: QuoteLineInput,
  current?: QuoteLineRow,
): Promise<PreparedQuoteLine> {
  const { workspaceId } = pricing;
  const kind = input.kind ?? current?.kind ?? "item";
  const itemId =
    kind === "charge"
      ? null
      : input.itemId !== undefined
        ? input.itemId
        : (current?.itemId ?? null);
  const freshItem = itemId !== (current?.itemId ?? null);
  const item = itemId
    ? (await loadStockItems(executor, workspaceId, [itemId])).get(itemId)
    : undefined;
  if (itemId && !item) bad("itemId: item not found");
  if (item && !item.active && freshItem) {
    bad("itemId: this item is not in use");
  }
  // Refused, not ignored: 5 boxes would become 5 pieces.
  if (item && input.unitId && input.unitId !== item.unitId) {
    bad(`unitId: ${stockItemLabel(item)} is sold in ${item.unitCode}`);
  }

  const keep = <T>(value: T | undefined, saved: T | undefined, other: T): T =>
    value !== undefined ? value : freshItem ? other : (saved ?? other);
  const description =
    text(keep(input.description, current?.description, null)) ?? item?.name;
  if (!description) bad("description: say what is being sold");

  const unitId =
    kind === "charge"
      ? null
      : item
        ? item.unitId
        : keep(input.unitId, current?.unitId, null);
  const unit =
    item ?? (unitId ? await loadUnit(executor, workspaceId, unitId) : null);

  const noQuote = input.noQuote ?? current?.noQuote ?? false;
  if (noQuote && kind === "charge") {
    bad("noQuote: remove the charge instead");
  }
  const noQuoteReasonId = noQuote
    ? input.noQuoteReasonId !== undefined
      ? input.noQuoteReasonId
      : (current?.noQuoteReasonId ?? null)
    : null;
  if (noQuoteReasonId && noQuoteReasonId !== current?.noQuoteReasonId) {
    await checkReason(executor, workspaceId, noQuoteReasonId);
  }

  let wanted: readonly QuoteBreakInput[] =
    input.breaks ??
    current?.breaks.map(({ id, quantity }) => ({ id, quantity })) ??
    [];
  if (kind === "charge") {
    const [only, ...more] = wanted;
    if (more.length > 0) bad("breaks: a charge has one price");
    if (only && compareDecimal(only.quantity, "1", 12) !== 0) {
      bad("breaks: a charge has the quantity 1");
    }
  }
  if (wanted.length === 0 && !noQuote) {
    wanted = [{ quantity: "1" }];
  }

  let unitCost: string | null;
  if (input.unitCost) {
    unitCost = checkedPrice(input.unitCost, "unitCost");
  } else if (input.unitCost === undefined && current && !freshItem) {
    unitCost = current.unitCost;
  } else {
    unitCost = itemId
      ? ((
          await costOfItems(executor, workspaceId, [itemId], pricing.currency)
        ).get(itemId) ?? null)
      : null;
  }

  let partNumber = keep(
    input.customerPartNumber,
    current?.customerPartNumber,
    null,
  );
  if (itemId && input.customerPartNumber === undefined && freshItem) {
    partNumber =
      (await customerPartNumbers(executor, pricing.customer.id, [itemId])).get(
        itemId,
      )?.partNumber ?? null;
  }

  return {
    kind,
    itemId,
    description,
    customerPartNumber: text(partNumber),
    unitId,
    noQuote,
    noQuoteReasonId,
    unitCost,
    note: text(input.note !== undefined ? input.note : current?.note),
    internalNote: text(
      input.internalNote !== undefined
        ? input.internalNote
        : current?.internalNote,
    ),
    ...(input.taxCodeId !== undefined
      ? await taxForLine(executor, workspaceId, input.taxCodeId, "sales")
      : {}),
    breaks: await prepareBreaks(executor, pricing, {
      itemId,
      unit,
      breaks: wanted,
      known: current?.breaks ?? [],
      freshItem: current !== undefined && freshItem,
      freshCost: input.unitCost !== undefined,
      configuration:
        current && itemId && !freshItem
          ? await configurationOf(executor, "sales_quote_line", current.id)
          : null,
    }),
  };
}

/**
 * Saves a line's quantities in place: known ones keep their id, the ones left
 * out go.
 */
export async function writeBreaks(
  tx: Transaction,
  line: { id: string; workspaceId: string },
  breaks: readonly PreparedBreak[],
  known: readonly { id: string }[] = [],
): Promise<void> {
  const kept = new Set(breaks.flatMap((entry) => entry.id ?? []));
  const gone = known.filter((row) => !kept.has(row.id)).map((row) => row.id);
  if (gone.length > 0) {
    await tx
      .delete(salesQuoteBreakTable)
      .where(inArray(salesQuoteBreakTable.id, gone));
  }
  // Two quantities may trade places: each is moved out of the way first.
  const changed = breaks.filter((entry) => entry.id);
  for (const [index, entry] of changed.entries()) {
    await tx
      .update(salesQuoteBreakTable)
      .set({ quantity: `${900_000_000_000 - index}` })
      .where(eq(salesQuoteBreakTable.id, entry.id as string));
  }
  for (const { id, ...values } of breaks) {
    if (id) {
      await tx
        .update(salesQuoteBreakTable)
        .set(values)
        .where(eq(salesQuoteBreakTable.id, id));
    } else {
      await tx.insert(salesQuoteBreakTable).values({
        ...values,
        workspaceId: line.workspaceId,
        lineId: line.id,
      });
    }
  }
}

/**
 * The sales rules a quote's lines break, each quantity on its own. A
 * quantity nobody priced yet is not "below the lowest price".
 */
export async function quoteRuleProblems(
  executor: Executor,
  customer: Pick<CustomerRow, "id" | "workspaceId" | "type">,
  lines: readonly {
    id: string;
    noQuote: boolean;
    itemId: string | null;
    breaks: readonly PreparedBreak[];
  }[],
): Promise<PostingProblem[]> {
  const rows = lines.flatMap((line) =>
    line.noQuote
      ? []
      : line.breaks.map((entry, index) => ({
          id: `${line.id}:${index}`,
          lineId: line.id,
          itemId: line.itemId,
          quantity: entry.quantity,
          unitPrice: entry.unitPrice,
          discountPercent: entry.discountPercent,
          priced: entry.priceSource !== null,
        })),
  );
  const byId = new Map(rows.map((row) => [row.id, row]));
  const problems = await salesRuleProblems(executor, {
    workspaceId: customer.workspaceId,
    customerId: customer.id,
    customerType: customer.type,
    lines: rows,
  });
  return problems.flatMap((problem) => {
    const row = problem.target ? byId.get(problem.target.id) : undefined;
    if (!row) return [problem];
    if (!row.priced && problem.code === "sales_rule_min_unit_price") return [];
    return [
      { ...problem, target: { type: "sales_quote_line", id: row.lineId } },
    ];
  });
}

import { compareDecimal, roundDecimal } from "@margaya/apps";
import { eq, inArray } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  changesPrice,
  configurationsOf,
  unlinkConfiguration,
} from "../configurator/uses";
import {
  assertCustomerParts,
  customerPartNumbers,
  customerProblems,
  loadCustomer,
  pricesFor,
} from "../customer/service";
import {
  salesQuoteBreakTable,
  salesQuoteLineTable,
  salesQuoteTable,
} from "../database/schema";
import { MARKUP_PRICE } from "../finance/pricing-math";
import { documentExchangeRate } from "../finance/sales-tax";
import type { Executor } from "../inventory/catalog";
import { isValidDateString } from "../utils/calendar-date";
import { assertPreflight, type Transaction } from "../utils/posting";
import {
  announceQuote,
  assertQuoteAllows,
  type LockedQuote,
  loadQuoteLines,
  onQuote,
  type QuoteCall,
  type QuoteLineRow,
  type QuoteRow,
  quoteAcknowledged,
  quoteHistory,
} from "./core";
import {
  configuredBreakPrice,
  costOfItems,
  type PreparedQuoteLine,
  prepareQuoteLine,
  type QuoteLineInput,
  type QuotePricing,
  quoteRuleProblems,
  writeBreaks,
} from "./lines";
import {
  assertQuoteOwner,
  customerDefaults,
  insertQuoteLines,
} from "./service";
import { MANUAL_PRICE, MAX_LINES, QUOTE_LINE_NOT_FOUND } from "./types";

// Writing a draft: its header and its lines. Only a draft takes them; a sent
// quote keeps what the customer read, except who looks after it and the notes
// for us.

function bad(message: string): never {
  throw new HTTPException(400, { message });
}

export type QuotePatch = {
  customerId?: string;
  contactId?: string | null;
  shipToId?: string | null;
  billToId?: string | null;
  reference?: string | null;
  ownerId?: string | null;
  currency?: string;
  taxPercent?: string;
  expiresOn?: string | null;
  terms?: string | null;
  customerNotes?: string | null;
  internalNotes?: string | null;
};

const ANY_TIME: readonly string[] = ["ownerId", "internalNotes"];

type Accepted = { acknowledgedWarnings?: readonly string[] };

async function pricingOf(
  executor: Executor,
  quote: QuoteRow,
  today: string,
): Promise<QuotePricing> {
  return {
    workspaceId: quote.workspaceId,
    customer: await loadCustomer(executor, quote.workspaceId, quote.customerId),
    currency: quote.currency,
    today,
  };
}

function touch(tx: Transaction, quote: QuoteRow, userId: string | null) {
  return tx
    .update(salesQuoteTable)
    .set({ updatedBy: userId, updatedAt: new Date() })
    .where(eq(salesQuoteTable.id, quote.id));
}

/** Looks every price up again that came from a price list, or had none. */
async function repriceListed(
  tx: Transaction,
  pricing: QuotePricing,
  lines: readonly QuoteLineRow[],
): Promise<number> {
  const listed = lines.flatMap((line) =>
    line.itemId
      ? line.breaks
          .filter(
            (entry) =>
              entry.priceSource !== MANUAL_PRICE &&
              entry.priceSource !== MARKUP_PRICE,
          )
          .map((entry) => ({
            entry,
            itemId: line.itemId as string,
            lineId: line.id,
          }))
      : [],
  );
  // The options chosen on a line change its list price.
  const configurations = await configurationsOf(tx, "sales_quote_line", [
    ...new Set(listed.map(({ lineId }) => lineId)),
  ]);
  const prices = await pricesFor(tx, {
    workspaceId: pricing.workspaceId,
    customer: pricing.customer,
    currency: pricing.currency,
    onDate: pricing.today,
    lines: listed.map(({ entry, itemId }) => ({
      key: entry.id,
      itemId,
      quantity: roundDecimal(entry.quantity),
    })),
  });
  let changed = 0;
  for (const { entry, itemId, lineId } of listed) {
    const price = prices.get(entry.id) ?? null;
    const configuration = configurations.get(lineId);
    const { unitPrice, priceSource, pricingRuleId, priceTrace } =
      configuration?.itemId === itemId && changesPrice(configuration)
        ? configuredBreakPrice(
            configuration,
            pricing.currency,
            price?.unitPrice,
          )
        : {
            unitPrice: price?.unitPrice ?? "0",
            priceSource: price?.source ?? null,
            pricingRuleId: price?.pricingRuleId ?? null,
            priceTrace: price?.priceTrace ?? null,
          };
    if (
      compareDecimal(unitPrice, entry.unitPrice) === 0 &&
      priceSource === entry.priceSource &&
      pricingRuleId === entry.pricingRuleId &&
      priceTrace === entry.priceTrace
    ) {
      continue;
    }
    changed += 1;
    await tx
      .update(salesQuoteBreakTable)
      .set({ unitPrice, priceSource, pricingRuleId, priceTrace })
      .where(eq(salesQuoteBreakTable.id, entry.id));
  }
  return changed;
}

/** Item costs again, in the quote's currency; a typed-in line keeps its own. */
async function refreshCosts(
  tx: Transaction,
  pricing: QuotePricing,
  lines: readonly QuoteLineRow[],
  /** The currency changed: a cost in the old one means nothing. */
  always: boolean,
) {
  const itemIds = [...new Set(lines.flatMap((line) => line.itemId ?? []))];
  const costs = await costOfItems(
    tx,
    pricing.workspaceId,
    itemIds,
    pricing.currency,
  );
  // A cost rolled up per quantity was in the old currency too.
  const breakIds = always
    ? lines.flatMap((line) => line.breaks.map((entry) => entry.id))
    : [];
  if (breakIds.length > 0) {
    await tx
      .update(salesQuoteBreakTable)
      .set({ unitCost: null, costBreakdown: null })
      .where(inArray(salesQuoteBreakTable.id, breakIds));
  }
  for (const line of lines) {
    const unitCost = line.itemId ? (costs.get(line.itemId) ?? null) : null;
    if (!always && (unitCost === null || line.unitCost !== null)) continue;
    if (unitCost === line.unitCost) continue;
    await tx
      .update(salesQuoteLineTable)
      .set({ unitCost, updatedAt: new Date() })
      .where(eq(salesQuoteLineTable.id, line.id));
  }
}

export async function updateQuote(
  call: QuoteCall & { patch: QuotePatch } & Accepted,
): Promise<void> {
  const { patch, userId } = call;
  await onQuote(call, "quote_update", async (state, context) => {
    const { tx } = context;
    const { quote, lines, today } = state;
    const named = (Object.keys(patch) as (keyof QuotePatch)[]).filter(
      (field) => patch[field] !== undefined,
    );
    if (named.some((field) => !ANY_TIME.includes(field))) {
      assertQuoteAllows("edit", state);
    }
    if (patch.ownerId && patch.ownerId !== quote.ownerId) {
      await assertQuoteOwner(tx, quote.workspaceId, patch.ownerId);
    }
    if (patch.expiresOn && !isValidDateString(patch.expiresOn)) {
      bad("expiresOn: use YYYY-MM-DD");
    }
    const moved =
      patch.customerId !== undefined && patch.customerId !== quote.customerId;
    if (moved && quote.revision > 0) {
      bad("customerId: a revision keeps its customer; copy the quote instead");
    }
    const customer = await loadCustomer(
      tx,
      quote.workspaceId,
      patch.customerId ?? quote.customerId,
    );
    await assertCustomerParts(tx, customer, patch);
    const { acknowledged } = assertPreflight(
      moved ? customerProblems(customer, "draft") : [],
      call.acknowledgedWarnings,
    );
    const currency = (
      patch.currency ?? (moved ? customer.currency : quote.currency)
    ).toUpperCase();
    const text = (value: string | null | undefined) =>
      value === undefined ? undefined : value?.trim() || null;
    const set: Partial<QuoteRow> = {
      ...(moved
        ? {
            customerId: customer.id,
            ...(await customerDefaults(tx, customer.id)),
            taxPercent: customer.taxPercent,
          }
        : {}),
      ...(patch.contactId !== undefined ? { contactId: patch.contactId } : {}),
      ...(patch.shipToId !== undefined ? { shipToId: patch.shipToId } : {}),
      ...(patch.billToId !== undefined ? { billToId: patch.billToId } : {}),
      ...(patch.taxPercent !== undefined
        ? { taxPercent: patch.taxPercent }
        : {}),
      reference: text(patch.reference),
      ownerId: patch.ownerId,
      expiresOn: patch.expiresOn,
      terms: text(patch.terms),
      customerNotes: text(patch.customerNotes),
      internalNotes: text(patch.internalNotes),
      currency,
    };
    const changed = (Object.keys(set) as (keyof QuoteRow)[]).filter((field) => {
      const value = set[field];
      if (value === undefined) return false;
      return field === "taxPercent"
        ? compareDecimal(String(value), quote.taxPercent, 3) !== 0
        : value !== quote[field];
    });
    if (changed.length === 0) return;
    const [saved] = await tx
      .update(salesQuoteTable)
      .set({
        ...Object.fromEntries(changed.map((field) => [field, set[field]])),
        // A new currency keeps today's rate to the company currency.
        ...(currency !== quote.currency
          ? {
              exchangeRate: await documentExchangeRate(
                tx,
                quote.workspaceId,
                currency,
                today,
              ),
            }
          : {}),
        updatedBy: userId,
        updatedAt: new Date(),
      })
      .where(eq(salesQuoteTable.id, quote.id))
      .returning();
    if (!saved) throw new Error("The quote was not saved");
    if (moved || currency !== quote.currency) {
      const pricing = { ...(await pricingOf(tx, saved, today)), customer };
      await repriceListed(tx, pricing, lines);
      if (currency !== quote.currency) {
        await refreshCosts(tx, pricing, lines, true);
      }
    }
    if (moved) await renumberParts(tx, saved, lines);
    await quoteAcknowledged(tx, quote, userId, acknowledged);
    // Which fields changed, never an amount.
    await quoteHistory(tx, quote, "updated", userId, { fields: changed });
    announceQuote(context, quote);
  });
}

/** Another customer calls the same items by other numbers. */
async function renumberParts(
  tx: Transaction,
  quote: QuoteRow,
  lines: readonly QuoteLineRow[],
) {
  const itemIds = lines.flatMap((line) => line.itemId ?? []);
  const numbers = await customerPartNumbers(tx, quote.customerId, itemIds);
  for (const line of lines) {
    if (!line.itemId) continue;
    await tx
      .update(salesQuoteLineTable)
      .set({ customerPartNumber: numbers.get(line.itemId)?.partNumber ?? null })
      .where(eq(salesQuoteLineTable.id, line.id));
  }
}

/** Runs the sales rules over the lines being saved. */
async function checkLines(
  tx: Transaction,
  state: LockedQuote,
  pricing: QuotePricing,
  lines: readonly (PreparedQuoteLine & { id: string })[],
  call: QuoteCall & Accepted,
) {
  const { acknowledged } = assertPreflight(
    await quoteRuleProblems(tx, pricing.customer, lines),
    call.acknowledgedWarnings,
  );
  await quoteAcknowledged(tx, state.quote, call.userId, acknowledged);
}

export async function addQuoteLines(
  call: QuoteCall & { lines: readonly QuoteLineInput[] } & Accepted,
): Promise<void> {
  await onQuote(call, "quote_add_lines", async (state, context) => {
    const { tx } = context;
    assertQuoteAllows("edit", state);
    const { quote, lines } = state;
    if (lines.length + call.lines.length > MAX_LINES) {
      bad(`A quote has at most ${MAX_LINES} lines`);
    }
    const pricing = await pricingOf(tx, quote, state.today);
    const prepared: PreparedQuoteLine[] = [];
    for (const line of call.lines) {
      prepared.push(await prepareQuoteLine(tx, pricing, line));
    }
    await checkLines(
      tx,
      state,
      pricing,
      prepared.map((line, index) => ({ ...line, id: `new-${index + 1}` })),
      call,
    );
    await insertQuoteLines(
      tx,
      quote,
      prepared,
      Math.max(-1, ...lines.map((line) => line.position)) + 1,
    );
    await touch(tx, quote, call.userId);
    await quoteHistory(tx, quote, "lines_added", call.userId, {
      lines: prepared.map((line) => line.description),
    });
    announceQuote(context, quote);
  });
}

function lineOf(lines: readonly QuoteLineRow[], lineId: string): QuoteLineRow {
  const line = lines.find((entry) => entry.id === lineId);
  if (!line) throw new HTTPException(404, { message: QUOTE_LINE_NOT_FOUND });
  return line;
}

export async function updateQuoteLine(
  call: QuoteCall & { lineId: string; patch: QuoteLineInput } & Accepted,
): Promise<void> {
  await onQuote(call, "quote_update_line", async (state, context) => {
    const { tx } = context;
    assertQuoteAllows("edit", state);
    const { quote } = state;
    const line = lineOf(state.lines, call.lineId);
    const pricing = await pricingOf(tx, quote, state.today);
    const { breaks, ...values } = await prepareQuoteLine(
      tx,
      pricing,
      call.patch,
      line,
    );
    await checkLines(
      tx,
      state,
      pricing,
      [{ ...values, breaks, id: line.id }],
      call,
    );
    await tx
      .update(salesQuoteLineTable)
      .set({ ...values, updatedAt: new Date() })
      .where(eq(salesQuoteLineTable.id, line.id));
    // Another item has other options.
    if (values.itemId !== line.itemId) {
      await unlinkConfiguration(tx, "sales_quote_line", line.id);
    }
    await writeBreaks(tx, line, breaks, line.breaks);
    await touch(tx, quote, call.userId);
    await quoteHistory(tx, quote, "line_updated", call.userId, {
      line: values.description,
    });
    announceQuote(context, quote);
  });
}

export async function removeQuoteLine(
  call: QuoteCall & { lineId: string },
): Promise<void> {
  await onQuote(call, "quote_remove_line", async (state, context) => {
    const { tx } = context;
    assertQuoteAllows("edit", state);
    const line = lineOf(state.lines, call.lineId);
    await tx
      .delete(salesQuoteLineTable)
      .where(eq(salesQuoteLineTable.id, line.id));
    await touch(tx, state.quote, call.userId);
    await quoteHistory(tx, state.quote, "line_removed", call.userId, {
      line: line.description,
    });
    announceQuote(context, state.quote);
  });
}

export async function sortQuoteLines(
  call: QuoteCall & { lineIds: readonly string[] },
): Promise<void> {
  await onQuote(call, "quote_sort_lines", async (state, context) => {
    const { tx } = context;
    assertQuoteAllows("edit", state);
    const { quote, lines } = state;
    if (
      new Set(call.lineIds).size !== lines.length ||
      call.lineIds.length !== lines.length ||
      !lines.every((line) => call.lineIds.includes(line.id))
    ) {
      bad("lineIds: name every line of the quote once");
    }
    for (const [position, id] of call.lineIds.entries()) {
      await tx
        .update(salesQuoteLineTable)
        .set({ position })
        .where(eq(salesQuoteLineTable.id, id));
    }
    await touch(tx, quote, call.userId);
    announceQuote(context, quote);
  });
}

/** Today's list prices, and the costs nobody filled in yet. */
export async function repriceQuote(
  call: QuoteCall,
): Promise<{ changed: number }> {
  const { result } = await onQuote(
    call,
    "quote_reprice",
    async (state, context) => {
      const { tx } = context;
      assertQuoteAllows("edit", state);
      const { quote } = state;
      const pricing = await pricingOf(tx, quote, state.today);
      const changed = await repriceListed(tx, pricing, state.lines);
      await refreshCosts(
        tx,
        pricing,
        await loadQuoteLines(tx, quote.id),
        false,
      );
      if (changed > 0) {
        await touch(tx, quote, call.userId);
        await quoteHistory(tx, quote, "repriced", call.userId, { changed });
      }
      announceQuote(context, quote);
      return { changed };
    },
  );
  return result;
}

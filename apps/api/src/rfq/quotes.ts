import { compareDecimal, roundDecimal } from "@margaya/apps";
import { and, eq, inArray, notInArray, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  supplierQuoteLineTable,
  supplierQuotePriceTable,
  supplierQuoteTable,
} from "../database/schema";
import { supplierContactId } from "../purchase-order/create";
import { checkedPrice } from "../purchase-order/lines";
import { currencyAmount } from "../purchase-order/money";
import { takeNextNumber } from "../purchasing/platform";
import { SUPPLIER_QUOTE_RECORD_TYPE } from "../purchasing/types";
import { diffFields } from "../record-event";
import { revokeShareLinks } from "../share-link/service";
import {
  assertTransition,
  type PostingContext,
  type Transaction,
} from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import {
  announce,
  assertUsableSupplier,
  comparisonRate,
  loadQuoteLines,
  lockQuote,
  type QuoteLineWithPrices,
  type QuoteRow,
  quoteHistory,
  type RfqRow,
} from "./core";
import { type LineTarget, prepareQuoteLine } from "./lines";
import { dropQuotes } from "./rfqs";
import {
  type QuoteAction,
  quoteMachine,
  reopenedQuoteStatus,
  requestAllows,
} from "./status";
import { LINE_NOT_FOUND, MAX_LINES } from "./types";

// One supplier's quote: typed in here, or answered by the supplier on their
// page (public-quote.ts). Prices change only through writePrices, which
// drops the choice of a price that is no longer what the buyer chose.

type Actor = { workspaceId: string; userId: string };

export type PriceInput = {
  quantity: string;
  /** Null: no offer for this quantity. */
  unitPrice: string | null;
  setupPrice?: string | null;
  leadTimeDays?: number | null;
};

export type QuoteFields = {
  contactId?: string | null;
  currency?: string;
  exchangeRate?: string;
  supplierReference?: string | null;
  validUntil?: string | null;
  shippingCost?: string;
  supplierNote?: string | null;
  internalNotes?: string | null;
};

export type QuoteLineInput = LineTarget & {
  noBid?: boolean;
  supplierNote?: string | null;
  prices: PriceInput[];
};

const text = (value: string | null | undefined) => value?.trim() || null;

/** 409 unless the quote's status and its request both allow `action`. */
export function assertQuoteAction(
  action: QuoteAction,
  quote: QuoteRow,
  rfq: RfqRow | null,
) {
  const status = assertTransition(quoteMachine, quote.status, action);
  if (!requestAllows(action, rfq?.status ?? null)) {
    throw new HTTPException(409, {
      message:
        rfq?.status === "draft"
          ? "Send the request first"
          : `The request is ${rfq?.status}`,
    });
  }
  return status;
}

/**
 * Saves the prices of one line, tier by tier. A tier keeps its "chosen" mark
 * only while its price and setup charge stay the same, so nobody orders at a
 * price they did not pick. Returns whether anything changed.
 */
export async function writePrices(
  tx: Transaction,
  line: Pick<QuoteLineWithPrices, "id" | "workspaceId" | "prices">,
  prices: readonly PriceInput[],
): Promise<boolean> {
  let changed = false;
  for (const input of prices) {
    const quantity = roundDecimal(input.quantity);
    const unitPrice =
      input.unitPrice === null ? null : checkedPrice(input.unitPrice, "price");
    const values = {
      unitPrice,
      setupPrice:
        unitPrice === null
          ? "0"
          : checkedPrice(input.setupPrice ?? "0", "setupPrice", 4),
      leadTimeDays: unitPrice === null ? null : (input.leadTimeDays ?? null),
    };
    const known = line.prices.find(
      (price) => compareDecimal(price.quantity, quantity) === 0,
    );
    if (!known) {
      await tx.insert(supplierQuotePriceTable).values({
        workspaceId: line.workspaceId,
        lineId: line.id,
        quantity,
        ...values,
      });
      changed = true;
      continue;
    }
    const samePrice =
      (known.unitPrice === null) === (unitPrice === null) &&
      compareDecimal(known.unitPrice ?? "0", unitPrice ?? "0") === 0 &&
      compareDecimal(known.setupPrice, values.setupPrice) === 0;
    if (samePrice && known.leadTimeDays === values.leadTimeDays) continue;
    await tx
      .update(supplierQuotePriceTable)
      .set({ ...values, ...(samePrice ? {} : { selected: false }) })
      .where(eq(supplierQuotePriceTable.id, known.id));
    changed = true;
  }
  return changed;
}

export async function createQuote(
  context: PostingContext,
  input: Actor & QuoteFields & { supplierId: string; lines?: QuoteLineInput[] },
): Promise<QuoteRow> {
  const { tx } = context;
  const { workspaceId, userId } = input;
  const supplier = await assertUsableSupplier(
    tx,
    workspaceId,
    input.supplierId,
  );
  const currency = input.currency ?? supplier.currency;
  const number = await takeNextNumber(tx, {
    workspaceId,
    sequenceKey: SUPPLIER_QUOTE_RECORD_TYPE,
  });
  const [quote] = await tx
    .insert(supplierQuoteTable)
    .values({
      workspaceId,
      number,
      supplierId: supplier.id,
      contactId: await supplierContactId(tx, supplier.id, input.contactId),
      currency,
      ...(input.exchangeRate
        ? { exchangeRate: input.exchangeRate }
        : await comparisonRate(tx, workspaceId, currency)),
      supplierReference: text(input.supplierReference),
      validUntil: input.validUntil ?? null,
      shippingCost: currencyAmount(
        input.shippingCost ?? "0",
        currency,
        "shippingCost",
      ),
      supplierNote: text(input.supplierNote),
      internalNotes: text(input.internalNotes),
      createdBy: userId,
    })
    .returning();
  if (!quote) throw new Error("The quote was not saved");
  await quoteHistory(tx, quote, "created", userId, {
    number,
    supplier: supplier.name,
  });
  for (const [position, line] of (input.lines ?? []).entries()) {
    await insertQuoteLine(tx, quote, position, line);
  }
  announce(context, { quote });
  return quote;
}

const PRICE_FIELDS = new Set(["shippingCost", "exchangeRate"]);

export async function updateQuote(
  context: PostingContext,
  input: Actor & { quoteId: string; patch: QuoteFields },
): Promise<void> {
  const { tx } = context;
  const { patch } = input;
  const { quote, rfq } = await lockQuote(tx, input.workspaceId, input.quoteId);
  // Notes and the comparison rate are ours: they change until it is ordered.
  const ownOnly = Object.keys(patch).every(
    (key) => key === "internalNotes" || key === "exchangeRate",
  );
  if (!ownOnly) assertQuoteAction("edit", quote, rfq);
  else if (quote.status === "ordered" || quote.status === "cancelled") {
    assertTransition(quoteMachine, quote.status, "edit");
  }
  const currency = patch.currency ?? quote.currency;
  const set: Partial<typeof supplierQuoteTable.$inferInsert> = {
    ...(patch.contactId !== undefined
      ? {
          contactId: await supplierContactId(
            tx,
            quote.supplierId,
            patch.contactId,
          ),
        }
      : {}),
    ...(patch.currency !== undefined ? { currency } : {}),
    ...(patch.exchangeRate !== undefined
      ? { exchangeRate: roundDecimal(patch.exchangeRate, 12) }
      : currency !== quote.currency
        ? {
            // The old currency's rate means nothing for the new one.
            exchangeRate: "1",
            ...(await comparisonRate(tx, input.workspaceId, currency)),
          }
        : {}),
    ...(patch.supplierReference !== undefined
      ? { supplierReference: text(patch.supplierReference) }
      : {}),
    ...(patch.validUntil !== undefined ? { validUntil: patch.validUntil } : {}),
    ...(patch.shippingCost !== undefined || patch.currency !== undefined
      ? {
          shippingCost: currencyAmount(
            patch.shippingCost ?? roundDecimal(quote.shippingCost, 4),
            currency,
            "shippingCost",
          ),
        }
      : {}),
    ...(patch.supplierNote !== undefined
      ? { supplierNote: text(patch.supplierNote) }
      : {}),
    ...(patch.internalNotes !== undefined
      ? { internalNotes: text(patch.internalNotes) }
      : {}),
  };
  const before = {
    ...quote,
    shippingCost: roundDecimal(quote.shippingCost, 4),
    exchangeRate: roundDecimal(quote.exchangeRate, 12),
  };
  const changes = diffFields(before, set, Object.keys(set));
  if (Object.keys(changes).length === 0) return;
  await tx
    .update(supplierQuoteTable)
    .set(set)
    .where(eq(supplierQuoteTable.id, quote.id));
  // The history says that shipping changed, not to what.
  await quoteHistory(
    tx,
    quote,
    "updated",
    input.userId,
    Object.fromEntries(
      Object.entries(changes).filter(([field]) => !PRICE_FIELDS.has(field)),
    ),
  );
  announce(context, { quote, rfq });
}

export async function addQuoteLine(
  context: PostingContext,
  input: Actor & { quoteId: string; line: QuoteLineInput },
) {
  const { tx } = context;
  const { quote, rfq } = await lockQuote(tx, input.workspaceId, input.quoteId);
  assertQuoteAction("edit", quote, rfq);
  if (rfq) {
    throw new HTTPException(409, {
      message: "The lines of this quote come from its request",
    });
  }
  const [known] = await tx
    .select({
      count: sql<number>`count(*)::int`,
      last: sql<number>`coalesce(max(${supplierQuoteLineTable.position}), -1)::int`,
    })
    .from(supplierQuoteLineTable)
    .where(eq(supplierQuoteLineTable.quoteId, quote.id));
  if ((known?.count ?? 0) >= MAX_LINES) {
    throw new HTTPException(422, {
      message: `A quote has at most ${MAX_LINES} lines`,
    });
  }
  const line = await insertQuoteLine(
    tx,
    quote,
    (known?.last ?? -1) + 1,
    input.line,
  );
  await quoteHistory(tx, quote, "line_added", input.userId, {
    line: line.description,
  });
  announce(context, { quote });
}

async function insertQuoteLine(
  tx: Transaction,
  quote: QuoteRow,
  position: number,
  input: QuoteLineInput,
) {
  const { quantities, ...values } = await quoteLineValues(tx, quote, input);
  const [line] = await tx
    .insert(supplierQuoteLineTable)
    .values({
      ...values,
      noBid: input.noBid ?? false,
      supplierNote: text(input.supplierNote),
      workspaceId: quote.workspaceId,
      quoteId: quote.id,
      position,
    })
    .returning();
  if (!line) throw new Error("The line was not saved");
  await writePrices(tx, { ...line, prices: [] }, pricesFor(quantities, input));
  return line;
}

async function quoteLineValues(
  tx: Transaction,
  quote: QuoteRow,
  line: QuoteLineInput,
) {
  return prepareQuoteLine(
    tx,
    {
      workspaceId: quote.workspaceId,
      supplierId: quote.supplierId,
      currency: quote.currency,
      date: await workspaceToday(quote.workspaceId, tx),
    },
    line,
    line.prices.map((price) => price.quantity),
  );
}

/** A "no bid" line has quantities but no price. */
function pricesFor(
  quantities: readonly string[],
  line: QuoteLineInput,
): PriceInput[] {
  return quantities.map((quantity) => {
    const typed = line.prices.find(
      (price) => compareDecimal(price.quantity, quantity) === 0,
    );
    return line.noBid || !typed
      ? { quantity, unitPrice: null }
      : { ...typed, quantity };
  });
}

/**
 * One line of the quote. On a request's quote the item, the unit and the
 * quantities are the request's; only the answer changes.
 */
export async function updateQuoteLine(
  context: PostingContext,
  input: Actor & { quoteId: string; lineId: string; line: QuoteLineInput },
) {
  const { tx } = context;
  const { quote, rfq } = await lockQuote(tx, input.workspaceId, input.quoteId);
  assertQuoteAction("edit", quote, rfq);
  const line = (await loadQuoteLines(tx, [quote.id])).find(
    (row) => row.id === input.lineId,
  );
  if (!line) throw new HTTPException(404, { message: LINE_NOT_FOUND });
  const answer = {
    noBid: input.line.noBid ?? false,
    supplierNote: text(input.line.supplierNote),
  };
  let quantities = line.prices.map((price) => price.quantity);
  if (rfq) {
    await tx
      .update(supplierQuoteLineTable)
      .set({
        ...answer,
        supplierPartNumber: text(input.line.supplierPartNumber),
      })
      .where(eq(supplierQuoteLineTable.id, line.id));
  } else {
    const prepared = await quoteLineValues(tx, quote, input.line);
    const { quantities: wanted, ...values } = prepared;
    quantities = wanted;
    await tx
      .update(supplierQuoteLineTable)
      .set({ ...answer, ...values })
      .where(eq(supplierQuoteLineTable.id, line.id));
    await tx
      .delete(supplierQuotePriceTable)
      .where(
        and(
          eq(supplierQuotePriceTable.lineId, line.id),
          notInArray(supplierQuotePriceTable.quantity, wanted),
        ),
      );
  }
  await writePrices(tx, line, pricesFor(quantities, input.line));
  await quoteHistory(tx, quote, "line_updated", input.userId, {
    line: line.description,
  });
  announce(context, { quote, rfq });
}

export async function deleteQuoteLine(
  context: PostingContext,
  input: Actor & { quoteId: string; lineId: string },
) {
  const { tx } = context;
  const { quote, rfq } = await lockQuote(tx, input.workspaceId, input.quoteId);
  assertQuoteAction("edit", quote, rfq);
  if (rfq) {
    throw new HTTPException(409, {
      message:
        "The lines of this quote come from its request. Mark the line as not offered instead",
    });
  }
  const [line] = await tx
    .delete(supplierQuoteLineTable)
    .where(
      and(
        eq(supplierQuoteLineTable.id, input.lineId),
        eq(supplierQuoteLineTable.quoteId, quote.id),
      ),
    )
    .returning({ description: supplierQuoteLineTable.description });
  if (!line) throw new HTTPException(404, { message: LINE_NOT_FOUND });
  await quoteHistory(tx, quote, "line_removed", input.userId, {
    line: line.description,
  });
  announce(context, { quote });
}

export const hasPrice = (lines: readonly QuoteLineWithPrices[]) =>
  lines.some(
    (line) =>
      !line.noBid && line.prices.some((price) => price.unitPrice !== null),
  );

export async function changeQuoteStatus(
  context: PostingContext,
  input: Actor & {
    quoteId: string;
    action: "accept" | "decline" | "reopen" | "cancel";
    reason?: string | null;
  },
): Promise<void> {
  const { tx } = context;
  const { quote, rfq } = await lockQuote(tx, input.workspaceId, input.quoteId);
  const next = assertQuoteAction(input.action, quote, rfq);
  const status = input.action === "reopen" ? reopenedQuoteStatus(quote) : next;
  if (
    input.action === "accept" &&
    !hasPrice(await loadQuoteLines(tx, [quote.id]))
  ) {
    throw new HTTPException(422, {
      message: "Type at least one price before you settle the quote",
    });
  }
  await tx
    .update(supplierQuoteTable)
    .set({
      status,
      ...(input.action === "decline"
        ? { declineReason: text(input.reason) }
        : {}),
      ...(input.action === "reopen" ? { declineReason: null } : {}),
    })
    .where(eq(supplierQuoteTable.id, quote.id));
  if (input.action === "decline" || input.action === "cancel") {
    await clearChoices(tx, [quote.id]);
  }
  if (input.action === "cancel") {
    await revokeShareLinks(context, {
      workspaceId: quote.workspaceId,
      userId: input.userId,
      recordType: SUPPLIER_QUOTE_RECORD_TYPE,
      recordId: quote.id,
    });
  }
  await quoteHistory(tx, quote, "status_changed", input.userId, {
    status: { from: quote.status, to: status },
  });
  announce(context, { quote, rfq });
}

/** Takes every chosen price of these quotes back. */
export async function clearChoices(
  tx: Transaction,
  quoteIds: readonly string[],
) {
  if (quoteIds.length === 0) return;
  await tx
    .update(supplierQuotePriceTable)
    .set({ selected: false })
    .where(
      and(
        eq(supplierQuotePriceTable.selected, true),
        inArray(
          supplierQuotePriceTable.lineId,
          tx
            .select({ id: supplierQuoteLineTable.id })
            .from(supplierQuoteLineTable)
            .where(inArray(supplierQuoteLineTable.quoteId, [...quoteIds])),
        ),
      ),
    );
}

export async function deleteQuote(
  context: PostingContext,
  input: Actor & { quoteId: string },
) {
  const { tx } = context;
  const { quote, rfq } = await lockQuote(tx, input.workspaceId, input.quoteId);
  assertQuoteAction("delete", quote, rfq);
  if (quote.purchaseOrderId) {
    throw new HTTPException(409, {
      message: "This quote became an order, so it stays",
    });
  }
  await dropQuotes(tx, quote.workspaceId, [quote.id]);
  announce(context, { quote, rfq });
}

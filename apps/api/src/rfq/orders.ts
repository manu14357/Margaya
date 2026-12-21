import { and, eq, inArray } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  purchaseOrderTable,
  rfqTable,
  supplierQuotePriceTable,
  supplierQuoteTable,
} from "../database/schema";
import { createPurchaseOrder } from "../purchase-order/create";
import {
  RFQ_RECORD_TYPE,
  SUPPLIER_QUOTE_RECORD_TYPE,
} from "../purchasing/types";
import { inItemOrder, recordSupplierPrice } from "../supplier/lookup";
import {
  acknowledgementChanges,
  assertPreflight,
  assertTransition,
  type PostingContext,
  type PostingProblem,
  type Transaction,
  withSafePosting,
} from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import {
  announce,
  loadQuoteLines,
  loadRfqLines,
  lockQuote,
  lockRfq,
  lockRfqQuotes,
  type QuoteLineWithPrices,
  type QuotePriceRow,
  type QuoteRow,
  quoteHistory,
  type RfqRow,
  rfqHistory,
} from "./core";
import { assertQuoteAction, clearChoices } from "./quotes";
import { rfqMachine } from "./status";

// From quotes to orders. The buyer picks one price per line, then every
// chosen supplier gets one draft purchase order. The request's row is locked
// for the whole step and closes with it, so a double click, a second tab or
// a second buyer finds it closed and makes nothing.

type Actor = { workspaceId: string; userId: string };
export type CreatedOrder = {
  id: string;
  number: string;
  quoteId: string;
  supplierId: string;
};

const CHOOSABLE: ReadonlySet<QuoteRow["status"]> = new Set([
  "submitted",
  "active",
]);

/**
 * Chooses the winning price of some lines of a sent request; null takes a
 * line's choice back. A line has at most one winner across all suppliers.
 */
export async function chooseWinners(
  context: PostingContext,
  input: Actor & {
    rfqId: string;
    picks: readonly { rfqLineId: string; priceId: string | null }[];
  },
): Promise<void> {
  const { tx } = context;
  const rfq = await lockRfq(tx, input.workspaceId, input.rfqId);
  assertTransition(rfqMachine, rfq.status, "close");
  const quotes = new Map(
    (await lockRfqQuotes(tx, rfq.id)).map((quote) => [quote.id, quote]),
  );
  const lines = await loadQuoteLines(tx, [...quotes.keys()]);
  const asked = new Set(
    (await loadRfqLines(tx, rfq.id)).map((line) => line.id),
  );
  const chosen: string[] = [];
  const picked = new Set<string>();
  for (const { rfqLineId, priceId } of input.picks) {
    if (!asked.has(rfqLineId) || picked.has(rfqLineId)) {
      throw new HTTPException(400, {
        message: "picks: each line of this request once",
      });
    }
    picked.add(rfqLineId);
    if (priceId === null) continue;
    const line = lines.find(
      (row) =>
        row.rfqLineId === rfqLineId &&
        row.prices.some((price) => price.id === priceId),
    );
    const price = line?.prices.find((row) => row.id === priceId);
    if (!line || !price) {
      throw new HTTPException(400, {
        message: "picks: not a price of this line",
      });
    }
    const quote = quotes.get(line.quoteId);
    if (
      !quote ||
      !CHOOSABLE.has(quote.status) ||
      line.noBid ||
      price.unitPrice === null
    ) {
      throw new HTTPException(409, {
        message: "This supplier doesn't offer the line any more. Reload",
      });
    }
    chosen.push(price.id);
  }
  const priceIds = lines
    .filter((line) => line.rfqLineId && picked.has(line.rfqLineId))
    .flatMap((line) => line.prices.map((price) => price.id));
  if (priceIds.length > 0) {
    await tx
      .update(supplierQuotePriceTable)
      .set({ selected: false })
      .where(
        and(
          inArray(supplierQuotePriceTable.id, priceIds),
          eq(supplierQuotePriceTable.selected, true),
        ),
      );
  }
  if (chosen.length > 0) {
    await tx
      .update(supplierQuotePriceTable)
      .set({ selected: true })
      .where(inArray(supplierQuotePriceTable.id, chosen));
  }
  announce(context, { rfq });
}

type Choice = {
  quote: QuoteRow;
  lines: { line: QuoteLineWithPrices; price: QuotePriceRow }[];
  all: QuoteLineWithPrices[];
};

function choicesOf(
  quotes: readonly QuoteRow[],
  lines: readonly QuoteLineWithPrices[],
): Choice[] {
  return quotes.flatMap((quote) => {
    const all = lines.filter((line) => line.quoteId === quote.id);
    const chosen = all.flatMap((line) => {
      const price = line.prices.find(
        (row) => row.selected && row.unitPrice !== null,
      );
      return price && !line.noBid ? [{ line, price }] : [];
    });
    return chosen.length > 0 ? [{ quote, lines: chosen, all }] : [];
  });
}

/** What saving a quote's prices writes: every priced tier, with lead time. */
export function quotePriceInputs(
  quote: QuoteRow,
  lines: readonly QuoteLineWithPrices[],
) {
  return inItemOrder(lines).flatMap((line) =>
    !line.itemId || line.noBid
      ? []
      : line.prices.flatMap((price) =>
          price.unitPrice === null
            ? []
            : [
                {
                  workspaceId: quote.workspaceId,
                  supplierId: quote.supplierId,
                  itemId: line.itemId as string,
                  quantity: price.quantity,
                  unitPrice: price.unitPrice,
                  currency: quote.currency,
                  purchaseUnitId: line.unitId,
                  conversionFactor: line.conversionFactor,
                  supplierPartNumber: line.supplierPartNumber,
                  leadTimeDays: price.leadTimeDays,
                },
              ],
        ),
  );
}

/** Every priced tier of a quote goes to the supplier's price list. */
export async function saveQuotePrices(
  context: PostingContext,
  quote: QuoteRow,
  userId: string,
  lines: readonly QuoteLineWithPrices[],
): Promise<number> {
  const inputs = quotePriceInputs(quote, lines);
  for (const input of inputs) {
    await recordSupplierPrice(context, {
      ...input,
      userId,
      source: "quote",
      sourceId: quote.id,
    });
  }
  return inputs.length;
}

/**
 * The order a quote became is deleted or cancelled: the quote goes back to
 * its settled answer, ready to be ordered again. Its request stays closed
 * until somebody opens it, because that opens the suppliers' pages too.
 */
export async function returnOrderedQuote(
  context: PostingContext,
  input: Actor & { quoteId: string; order: { id: string; number: string } },
): Promise<void> {
  const { tx } = context;
  const { order, userId } = input;
  const { quote, rfq } = await lockQuote(tx, input.workspaceId, input.quoteId);
  if (quote.status !== "ordered" || quote.purchaseOrderId !== order.id) return;
  await tx
    .update(supplierQuoteTable)
    .set({ status: "active", purchaseOrderId: null })
    .where(eq(supplierQuoteTable.id, quote.id));
  await quoteHistory(tx, quote, "status_changed", userId, {
    status: { from: quote.status, to: "active" },
    order: order.number,
  });
  announce(context, { quote, rfq });
}

/**
 * A cancelled order opens again and takes its quote back, when that is still
 * settled and in no other order. Otherwise answers what the order's history
 * says about it: the quote's number, and the order that has it now.
 */
export async function retakeReturnedQuote(
  context: PostingContext,
  input: Actor & { quoteId: string; order: { id: string; number: string } },
): Promise<{ quote: string | null; order: string | null } | null> {
  const { tx } = context;
  const { order, userId } = input;
  const locked = await lockQuote(tx, input.workspaceId, input.quoteId).catch(
    (error: unknown) => {
      // Returned quotes can be deleted, also with their request.
      if (error instanceof HTTPException && error.status === 404) return null;
      throw error;
    },
  );
  if (!locked) return { quote: null, order: null };
  const { quote, rfq } = locked;
  if (quote.purchaseOrderId === order.id) return null;
  if (quote.status !== "active" || quote.purchaseOrderId) {
    const [other] = quote.purchaseOrderId
      ? await tx
          .select({ number: purchaseOrderTable.number })
          .from(purchaseOrderTable)
          .where(eq(purchaseOrderTable.id, quote.purchaseOrderId))
      : [];
    return { quote: quote.number, order: other?.number ?? null };
  }
  await tx
    .update(supplierQuoteTable)
    .set({ status: "ordered", purchaseOrderId: order.id })
    .where(eq(supplierQuoteTable.id, quote.id));
  await quoteHistory(tx, quote, "status_changed", userId, {
    status: { from: quote.status, to: "ordered" },
    order: order.number,
  });
  announce(context, { quote, rfq });
  return null;
}

/** One draft order per chosen supplier. The caller holds every lock. */
async function orderChoices(
  context: PostingContext,
  input: {
    userId: string;
    rfq: RfqRow | null;
    choices: readonly Choice[];
    savePrices: boolean;
    problems: PostingProblem[];
    acknowledgedWarnings?: string[];
  },
): Promise<CreatedOrder[]> {
  const { tx } = context;
  const { rfq, choices, userId } = input;
  const workspaceId = choices[0]?.quote.workspaceId ?? rfq?.workspaceId ?? "";
  const today = await workspaceToday(workspaceId, tx);
  const problems: PostingProblem[] = [...input.problems];
  if (choices.length === 0) {
    problems.push({
      code: "no_price_chosen",
      severity: "block",
      message: "Choose a price for at least one line first.",
    });
  }
  for (const { quote } of choices) {
    if (quote.validUntil && quote.validUntil < today) {
      problems.push({
        code: "quote_expired",
        severity: "warn",
        message: `${quote.number} was valid until ${quote.validUntil}.`,
        values: { quote: quote.number, date: quote.validUntil },
        target: { type: SUPPLIER_QUOTE_RECORD_TYPE, id: quote.id },
      });
    }
  }
  const { acknowledged } = assertPreflight(
    problems,
    input.acknowledgedWarnings,
  );

  // What the supplier was told about a line (a finish, a certificate) is part
  // of what was priced, so it goes on the order too.
  const asked = rfq ? await loadRfqLines(tx, rfq.id) : [];
  const notes = new Map(asked.map((line) => [line.id, line.note]));
  const orders: CreatedOrder[] = [];
  for (const { quote, lines, all } of choices) {
    const order = await createPurchaseOrder(context, {
      workspaceId,
      userId,
      supplierId: quote.supplierId,
      contactId: quote.contactId,
      currency: quote.currency,
      requiredDate: rfq?.requiredDate ?? null,
      supplierQuoteId: quote.id,
      supplierReference: quote.supplierReference,
      shippingCost: quote.shippingCost,
      lines: lines.map(({ line, price }) => ({
        itemId: line.itemId,
        description: line.description,
        supplierPartNumber: line.supplierPartNumber,
        quantity: price.quantity,
        unitId: line.unitId,
        conversionFactor: line.itemId ? line.conversionFactor : null,
        unitPrice: price.unitPrice,
        setupPrice: price.setupPrice,
        note: line.rfqLineId ? (notes.get(line.rfqLineId) ?? null) : null,
      })),
    });
    await tx
      .update(supplierQuoteTable)
      .set({ status: "ordered", purchaseOrderId: order.id })
      .where(eq(supplierQuoteTable.id, quote.id));
    await quoteHistory(tx, quote, "status_changed", userId, {
      status: { from: quote.status, to: "ordered" },
      order: order.number,
    });
    if (input.savePrices) await saveQuotePrices(context, quote, userId, all);
    announce(context, { quote });
    orders.push({
      ...order,
      quoteId: quote.id,
      supplierId: quote.supplierId,
    });
  }
  if (rfq) {
    await tx
      .update(rfqTable)
      .set({ status: "closed", closedAt: new Date() })
      .where(eq(rfqTable.id, rfq.id));
    await rfqHistory(tx, rfq, "status_changed", userId, {
      status: { from: rfq.status, to: "closed" },
      orders: orders.map((order) => order.number),
    });
    if (acknowledged.length > 0) {
      await rfqHistory(
        tx,
        rfq,
        "warnings_acknowledged",
        userId,
        acknowledgementChanges(acknowledged),
      );
    }
    announce(context, { rfq });
  }
  return orders;
}

/** Lines of the request nobody won: a warning, they stay unordered. */
async function unchosenLines(
  tx: Transaction,
  rfq: RfqRow,
  choices: readonly Choice[],
): Promise<PostingProblem[]> {
  const won = new Set(
    choices.flatMap((choice) => choice.lines.map(({ line }) => line.rfqLineId)),
  );
  const count = (await loadRfqLines(tx, rfq.id)).filter(
    (line) => !won.has(line.id),
  ).length;
  if (count === 0 || choices.length === 0) return [];
  return [
    {
      code: "lines_without_price",
      severity: "warn",
      message: `${count} ${count === 1 ? "line has" : "lines have"} no chosen price and will not be ordered. The request closes.`,
      values: { count },
    },
  ];
}

/** Orders every chosen price of a request and closes it. */
export async function orderRfq(
  input: Actor & {
    rfqId: string;
    savePrices: boolean;
    acknowledgedWarnings?: string[];
    idempotencyKey?: string | null;
  },
): Promise<{ orders: CreatedOrder[]; replayed: boolean }> {
  const { result, replayed } = await withSafePosting(
    {
      workspaceId: input.workspaceId,
      userId: input.userId,
      scope: "purchasing.rfq_order",
      recordType: RFQ_RECORD_TYPE,
      recordId: input.rfqId,
      idempotencyKey: input.idempotencyKey,
      lock: (tx) => lockRfq(tx, input.workspaceId, input.rfqId),
    },
    async (rfq, context) => {
      const { tx } = context;
      assertTransition(rfqMachine, rfq.status, "order");
      const quotes = (await lockRfqQuotes(tx, rfq.id)).filter((quote) =>
        CHOOSABLE.has(quote.status),
      );
      const choices = choicesOf(
        quotes,
        await loadQuoteLines(
          tx,
          quotes.map((quote) => quote.id),
        ),
      );
      return orderChoices(context, {
        ...input,
        rfq,
        choices,
        problems: await unchosenLines(tx, rfq, choices),
      });
    },
  );
  return { orders: result, replayed };
}

/**
 * Orders one quote with the prices named. On a request's quote this decides
 * the request: other suppliers' choices are dropped and it closes.
 */
export async function orderQuote(
  input: Actor & {
    quoteId: string;
    priceIds: readonly string[];
    savePrices: boolean;
    acknowledgedWarnings?: string[];
    idempotencyKey?: string | null;
  },
): Promise<{ orders: CreatedOrder[]; replayed: boolean }> {
  const { result, replayed } = await withSafePosting(
    {
      workspaceId: input.workspaceId,
      userId: input.userId,
      scope: "purchasing.quote_order",
      recordType: SUPPLIER_QUOTE_RECORD_TYPE,
      recordId: input.quoteId,
      idempotencyKey: input.idempotencyKey,
      lock: (tx) => lockQuote(tx, input.workspaceId, input.quoteId),
    },
    async ({ quote, rfq }, context) => {
      const { tx } = context;
      assertQuoteAction("order", quote, rfq);
      const wanted = new Set(input.priceIds);
      const lines = (await loadQuoteLines(tx, [quote.id])).map((line) => ({
        ...line,
        prices: line.prices.map((price) => ({
          ...price,
          selected: wanted.has(price.id),
        })),
      }));
      const chosen = lines.flatMap((line) =>
        line.prices.filter((price) => price.selected),
      );
      if (
        chosen.length !== wanted.size ||
        chosen.some((price) => price.unitPrice === null) ||
        lines.some(
          (line) =>
            line.prices.filter((price) => price.selected).length >
            (line.noBid ? 0 : 1),
        )
      ) {
        throw new HTTPException(400, {
          message: "priceIds: one price of each line you order",
        });
      }
      const quoteIds = rfq
        ? (await lockRfqQuotes(tx, rfq.id)).map((row) => row.id)
        : [quote.id];
      await clearChoices(tx, quoteIds);
      if (wanted.size > 0) {
        await tx
          .update(supplierQuotePriceTable)
          .set({ selected: true })
          .where(inArray(supplierQuotePriceTable.id, [...wanted]));
      }
      const choices = choicesOf([quote], lines);
      return orderChoices(context, {
        ...input,
        rfq,
        choices,
        problems: rfq ? await unchosenLines(tx, rfq, choices) : [],
      });
    },
  );
  return { orders: result, replayed };
}

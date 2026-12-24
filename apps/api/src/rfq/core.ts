import { and, asc, eq, inArray } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { exchangeRateOn } from "../costing/exchange";
import {
  rfqLineTable,
  rfqTable,
  shareLinkTable,
  supplierQuoteLineTable,
  supplierQuotePriceTable,
  supplierQuoteTable,
  supplierTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { companyCurrency } from "../item-cost/service";
import { publishPurchasingChange, recordEvent } from "../purchasing/platform";
import {
  RFQ_RECORD_TYPE,
  SUPPLIER_QUOTE_RECORD_TYPE,
} from "../purchasing/types";
import type { PostingContext, Transaction } from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import { QUOTE_NOT_FOUND, RFQ_NOT_FOUND } from "./types";

// Loading and locking requests and quotes. Every write locks the request
// first, then its quotes by id, then their links, so a supplier's answer, a
// decision here and an order from the same request run one at a time and
// never deadlock.

export type RfqRow = typeof rfqTable.$inferSelect;
export type RfqLineRow = typeof rfqLineTable.$inferSelect;
export type QuoteRow = typeof supplierQuoteTable.$inferSelect;
export type QuoteLineRow = typeof supplierQuoteLineTable.$inferSelect;
export type QuotePriceRow = typeof supplierQuotePriceTable.$inferSelect;

const rfqNotFound = () => new HTTPException(404, { message: RFQ_NOT_FOUND });
export const quoteNotFound = () =>
  new HTTPException(404, { message: QUOTE_NOT_FOUND });

const rfqIs = (workspaceId: string, rfqId: string) =>
  and(eq(rfqTable.id, rfqId), eq(rfqTable.workspaceId, workspaceId));
const quoteIs = (workspaceId: string, quoteId: string) =>
  and(
    eq(supplierQuoteTable.id, quoteId),
    eq(supplierQuoteTable.workspaceId, workspaceId),
  );

export async function loadRfq(
  executor: Executor,
  workspaceId: string,
  rfqId: string,
): Promise<RfqRow> {
  const [row] = await executor
    .select()
    .from(rfqTable)
    .where(rfqIs(workspaceId, rfqId))
    .limit(1);
  if (!row) throw rfqNotFound();
  return row;
}

export async function lockRfq(
  tx: Transaction,
  workspaceId: string,
  rfqId: string,
): Promise<RfqRow> {
  const [row] = await tx
    .select()
    .from(rfqTable)
    .where(rfqIs(workspaceId, rfqId))
    .limit(1)
    .for("update");
  if (!row) throw rfqNotFound();
  return row;
}

export async function loadQuote(
  executor: Executor,
  workspaceId: string,
  quoteId: string,
): Promise<QuoteRow> {
  const [row] = await executor
    .select()
    .from(supplierQuoteTable)
    .where(quoteIs(workspaceId, quoteId))
    .limit(1);
  if (!row) throw quoteNotFound();
  return row;
}

/** Locks a quote behind its request. */
export async function lockQuote(
  tx: Transaction,
  workspaceId: string,
  quoteId: string,
): Promise<{ quote: QuoteRow; rfq: RfqRow | null }> {
  const known = await loadQuote(tx, workspaceId, quoteId);
  const rfq = known.rfqId ? await lockRfq(tx, workspaceId, known.rfqId) : null;
  const [quote] = await tx
    .select()
    .from(supplierQuoteTable)
    .where(quoteIs(workspaceId, quoteId))
    .limit(1)
    .for("update");
  if (!quote) throw quoteNotFound();
  return { quote, rfq };
}

/** A locked request's quotes, locked too, in id order. */
export function lockRfqQuotes(
  tx: Transaction,
  rfqId: string,
): Promise<QuoteRow[]> {
  return tx
    .select()
    .from(supplierQuoteTable)
    .where(eq(supplierQuoteTable.rfqId, rfqId))
    .orderBy(asc(supplierQuoteTable.id))
    .for("update");
}

export function loadRfqLines(
  executor: Executor,
  rfqId: string,
): Promise<RfqLineRow[]> {
  return executor
    .select()
    .from(rfqLineTable)
    .where(eq(rfqLineTable.rfqId, rfqId))
    .orderBy(asc(rfqLineTable.position), asc(rfqLineTable.id));
}

export type QuoteLineWithPrices = QuoteLineRow & { prices: QuotePriceRow[] };

/** The lines of several quotes with their prices, in order. */
export async function loadQuoteLines(
  executor: Executor,
  quoteIds: readonly string[],
): Promise<QuoteLineWithPrices[]> {
  if (quoteIds.length === 0) return [];
  const lines = await executor
    .select()
    .from(supplierQuoteLineTable)
    .where(inArray(supplierQuoteLineTable.quoteId, [...quoteIds]))
    .orderBy(
      asc(supplierQuoteLineTable.position),
      asc(supplierQuoteLineTable.id),
    );
  if (lines.length === 0) return [];
  const prices = await executor
    .select()
    .from(supplierQuotePriceTable)
    .where(
      inArray(
        supplierQuotePriceTable.lineId,
        lines.map((line) => line.id),
      ),
    )
    .orderBy(asc(supplierQuotePriceTable.quantity));
  const byLine = new Map<string, QuotePriceRow[]>();
  for (const price of prices) {
    const list = byLine.get(price.lineId);
    if (list) list.push(price);
    else byLine.set(price.lineId, [price]);
  }
  return lines.map((line) => ({ ...line, prices: byLine.get(line.id) ?? [] }));
}

/** A quote of a supplier nobody may buy from is never asked for. */
/**
 * What a quote in `currency` is compared at: the workspace's exchange rate
 * of today, so nobody types a rate the workspace keeps already. Empty
 * without one; the buyer types it on the quote then.
 */
export async function comparisonRate(
  tx: Transaction,
  workspaceId: string,
  currency: string,
): Promise<{ exchangeRate?: string }> {
  const rate = await exchangeRateOn(tx, {
    workspaceId,
    from: currency,
    to: await companyCurrency(tx, workspaceId),
    date: await workspaceToday(workspaceId, tx),
  });
  return rate ? { exchangeRate: rate } : {};
}

export async function assertUsableSupplier(
  executor: Executor,
  workspaceId: string,
  supplierId: string,
) {
  const [supplier] = await executor
    .select()
    .from(supplierTable)
    .where(
      and(
        eq(supplierTable.id, supplierId),
        eq(supplierTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  if (!supplier)
    throw new HTTPException(400, { message: "Supplier not found" });
  if (supplier.status === "inactive" || supplier.status === "rejected") {
    throw new HTTPException(422, {
      message: `${supplier.name} is ${supplier.status === "inactive" ? "not in use" : "a rejected supplier"}`,
    });
  }
  return supplier;
}

/** One entry of a history. Never pass prices or totals. */
export function rfqHistory(
  tx: Transaction,
  rfq: Pick<RfqRow, "id" | "workspaceId">,
  action: string,
  actorId: string | null,
  changes?: Record<string, unknown> | null,
) {
  return recordEvent(tx, {
    workspaceId: rfq.workspaceId,
    recordType: RFQ_RECORD_TYPE,
    recordId: rfq.id,
    action,
    actorId,
    changes: changes ?? null,
  });
}

export function quoteHistory(
  tx: Transaction,
  quote: Pick<QuoteRow, "id" | "workspaceId">,
  action: string,
  actorId: string | null,
  changes?: Record<string, unknown> | null,
) {
  return recordEvent(tx, {
    workspaceId: quote.workspaceId,
    recordType: SUPPLIER_QUOTE_RECORD_TYPE,
    recordId: quote.id,
    action,
    actorId,
    changes: changes ?? null,
  });
}

/** Tells open clients what changed, after the commit. */
export function announce(
  context: Pick<PostingContext, "afterCommit">,
  rows: {
    rfq?: Pick<RfqRow, "id" | "workspaceId"> | null;
    quote?: Pick<QuoteRow, "id" | "workspaceId"> | null;
  },
) {
  const { rfq, quote } = rows;
  if (rfq) {
    context.afterCommit(() =>
      publishPurchasingChange({
        workspaceId: rfq.workspaceId,
        recordType: RFQ_RECORD_TYPE,
        recordId: rfq.id,
      }),
    );
  }
  if (quote) {
    context.afterCommit(() =>
      publishPurchasingChange({
        workspaceId: quote.workspaceId,
        recordType: SUPPLIER_QUOTE_RECORD_TYPE,
        recordId: quote.id,
      }),
    );
  }
}

/** A deleted quote's links go with it. */
export async function deleteQuoteLinks(
  tx: Transaction,
  workspaceId: string,
  quoteIds: readonly string[],
) {
  if (quoteIds.length === 0) return;
  await tx
    .delete(shareLinkTable)
    .where(
      and(
        eq(shareLinkTable.workspaceId, workspaceId),
        eq(shareLinkTable.recordType, SUPPLIER_QUOTE_RECORD_TYPE),
        inArray(shareLinkTable.recordId, [...quoteIds]),
      ),
    );
}

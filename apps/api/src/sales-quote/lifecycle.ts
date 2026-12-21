import { and, desc, eq, lt } from "drizzle-orm";
import { configurationsOf, linkConfiguration } from "../configurator/uses";
import { customerProblems, loadCustomer } from "../customer/service";
import {
  salesQuoteBreakTable,
  salesQuoteLineTable,
  salesQuoteTable,
} from "../database/schema";
import { removeRecordData, takeNextNumber } from "../sales/platform";
import { SALES_QUOTE_RECORD_TYPE } from "../sales/types";
import { revokeShareLinks } from "../share-link/service";
import {
  assertPreflight,
  type PostingContext,
  type Transaction,
} from "../utils/posting";
import {
  announceQuote,
  assertQuoteAllows,
  loadQuoteLines,
  onQuote,
  type QuoteCall,
  type QuoteLineRow,
  type QuoteRow,
  quoteAcknowledged,
  quoteHistory,
  quoteLabel,
} from "./core";
import { linkQuoteTasks } from "./service";
import { statusBeforeReplaced } from "./status";

// A quote after it went out: a new revision, a copy, cancelling, and
// throwing a draft away.

type Reference = { id: string; number: string };

/** A new draft with the text, lines and prices of another quote. */
async function copyQuote(
  tx: Transaction,
  source: QuoteRow,
  lines: readonly QuoteLineRow[],
  values: {
    number: string;
    revision: number;
    userId: string | null;
    opportunityTaskId: string | null;
    requestTaskId: string | null;
  },
): Promise<QuoteRow> {
  const { userId, ...own } = values;
  const [quote] = await tx
    .insert(salesQuoteTable)
    .values({
      workspaceId: source.workspaceId,
      customerId: source.customerId,
      contactId: source.contactId,
      shipToId: source.shipToId,
      billToId: source.billToId,
      reference: source.reference,
      ownerId: source.ownerId ?? userId,
      currency: source.currency,
      exchangeRate: source.exchangeRate,
      taxPercent: source.taxPercent,
      terms: source.terms,
      customerNotes: source.customerNotes,
      internalNotes: source.internalNotes,
      ...own,
      createdBy: userId,
      updatedBy: userId,
    })
    .returning();
  if (!quote) throw new Error("The quote was not saved");
  // The copy of a configured line keeps its chosen options.
  const configurations = await configurationsOf(
    tx,
    "sales_quote_line",
    lines.map((line) => line.id),
  );
  for (const line of lines) {
    const {
      id: _id,
      quoteId: _quoteId,
      acceptedBreakId: _accepted,
      createdAt: _created,
      updatedAt: _updated,
      breaks,
      ...kept
    } = line;
    const [row] = await tx
      .insert(salesQuoteLineTable)
      .values({ ...kept, quoteId: quote.id })
      .returning({ id: salesQuoteLineTable.id });
    if (!row) throw new Error("The quote line was not saved");
    const configuration = configurations.get(line.id);
    if (configuration && configuration.itemId === line.itemId) {
      await linkConfiguration(tx, {
        workspaceId: quote.workspaceId,
        configurationId: configuration.id,
        recordType: "sales_quote_line",
        recordId: row.id,
        userId,
      });
    }
    if (breaks.length === 0) continue;
    await tx.insert(salesQuoteBreakTable).values(
      breaks.map(({ id: _breakId, ...entry }) => ({
        ...entry,
        lineId: row.id,
      })),
    );
  }
  return quote;
}

function closeLinks(
  context: PostingContext,
  quote: QuoteRow,
  userId: string | null,
) {
  return revokeShareLinks(context, {
    workspaceId: quote.workspaceId,
    userId,
    recordType: SALES_QUOTE_RECORD_TYPE,
    recordId: quote.id,
  });
}

/**
 * Changing a sent quote: the next revision, as a draft, under the same
 * number. The old one becomes "replaced" and its links stop at once, so
 * nobody accepts an offer that is being changed.
 */
export async function reviseQuote(call: QuoteCall): Promise<Reference> {
  const { result } = await onQuote(
    call,
    "quote_revise",
    async (state, context) => {
      const { tx } = context;
      assertQuoteAllows("revise", state);
      const { quote, lines } = state;
      const next = await copyQuote(tx, quote, lines, {
        number: quote.number,
        revision: quote.revision + 1,
        userId: call.userId,
        opportunityTaskId: quote.opportunityTaskId,
        requestTaskId: quote.requestTaskId,
      });
      await tx
        .update(salesQuoteTable)
        .set({
          status: "replaced",
          updatedBy: call.userId,
          updatedAt: new Date(),
        })
        .where(eq(salesQuoteTable.id, quote.id));
      await closeLinks(context, quote, call.userId);
      await quoteHistory(tx, quote, "replaced", call.userId, {
        by: quoteLabel(next),
      });
      await quoteHistory(tx, next, "revised", call.userId, {
        from: quoteLabel(quote),
      });
      await linkQuoteTasks(tx, next, call.userId);
      announceQuote(context, quote);
      announceQuote(context, next);
      return { id: next.id, number: next.number };
    },
  );
  return result;
}

/** A quote of its own, with a new number, for the same customer. */
export async function duplicateQuote(
  call: QuoteCall & { acknowledgedWarnings?: readonly string[] },
): Promise<Reference> {
  const { result } = await onQuote(
    call,
    "quote_copy",
    async (state, context) => {
      const { tx } = context;
      const { quote, lines } = state;
      const customer = await loadCustomer(
        tx,
        quote.workspaceId,
        quote.customerId,
      );
      const { acknowledged } = assertPreflight(
        customerProblems(customer, "draft"),
        call.acknowledgedWarnings,
      );
      const copy = await copyQuote(tx, quote, lines, {
        number: await takeNextNumber(tx, {
          workspaceId: quote.workspaceId,
          sequenceKey: SALES_QUOTE_RECORD_TYPE,
        }),
        revision: 0,
        userId: call.userId,
        opportunityTaskId: null,
        requestTaskId: null,
      });
      await quoteHistory(tx, copy, "created", call.userId, {
        copiedFrom: quoteLabel(quote),
        lines: lines.length,
      });
      await quoteAcknowledged(tx, copy, call.userId, acknowledged);
      announceQuote(context, copy);
      return { id: copy.id, number: copy.number };
    },
  );
  return result;
}

/** We take it back. Its links stop. */
export async function cancelQuote(call: QuoteCall): Promise<void> {
  await onQuote(call, "quote_cancel", async (state, context) => {
    const { tx } = context;
    assertQuoteAllows("cancel", state);
    const { quote } = state;
    await tx
      .update(salesQuoteTable)
      .set({
        status: "cancelled",
        updatedBy: call.userId,
        updatedAt: new Date(),
      })
      .where(eq(salesQuoteTable.id, quote.id));
    await closeLinks(context, quote, call.userId);
    await quoteHistory(tx, quote, "cancelled", call.userId);
    announceQuote(context, quote);
  });
}

/**
 * Throws a draft away. The revision it was meant to replace stands again, as
 * it was; its links stay off, so it has to be shared anew.
 */
export async function deleteQuote(call: QuoteCall): Promise<{
  restoredId: string | null;
}> {
  const { result } = await onQuote(
    call,
    "quote_delete",
    async (state, context) => {
      const { tx } = context;
      assertQuoteAllows("delete", state);
      const { quote, today } = state;
      await removeRecordData(tx, {
        workspaceId: quote.workspaceId,
        recordType: SALES_QUOTE_RECORD_TYPE,
        recordId: quote.id,
      });
      await tx.delete(salesQuoteTable).where(eq(salesQuoteTable.id, quote.id));
      await quoteHistory(tx, quote, "deleted", call.userId, {
        number: quoteLabel(quote),
      });
      announceQuote(context, quote);
      if (quote.revision === 0) return { restoredId: null };
      const [previous] = await tx
        .select()
        .from(salesQuoteTable)
        .where(
          and(
            eq(salesQuoteTable.workspaceId, quote.workspaceId),
            eq(salesQuoteTable.number, quote.number),
            lt(salesQuoteTable.revision, quote.revision),
          ),
        )
        .orderBy(desc(salesQuoteTable.revision))
        .limit(1)
        .for("update");
      if (previous?.status !== "replaced") return { restoredId: null };
      const lines = await loadQuoteLines(tx, previous.id);
      const status = statusBeforeReplaced(
        previous,
        lines.map((line) => ({
          ...line,
          taken: line.acceptedBreakId !== null,
        })),
        today,
      );
      await tx
        .update(salesQuoteTable)
        .set({ status, updatedBy: call.userId, updatedAt: new Date() })
        .where(eq(salesQuoteTable.id, previous.id));
      await quoteHistory(tx, previous, "restored", call.userId, { status });
      announceQuote(context, previous);
      return { restoredId: previous.id };
    },
  );
  return result;
}

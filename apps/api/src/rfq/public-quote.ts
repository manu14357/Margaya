import { compareDecimal, roundDecimal } from "@margaya/apps";
import { eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  supplierQuoteLineTable,
  supplierQuoteTable,
  supplierTable,
  userTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { currencyAmount, currencyDigits } from "../purchase-order/money";
import { itemNumber, lineNames } from "../purchase-order/snapshot";
import { publicCompany } from "../share-link/company";
import {
  lockShareLink,
  markShareLinkAnswered,
  type ShareLinkRow,
  shareLinkUnavailable,
} from "../share-link/service";
import type { PostingContext, Transaction } from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import {
  announce,
  loadQuote,
  loadQuoteLines,
  loadRfq,
  loadRfqLines,
  lockQuote,
  type QuoteLineWithPrices,
  type QuoteRow,
  quoteHistory,
  type RfqRow,
  rfqHistory,
} from "./core";
import { notifyQuoteAnswered } from "./notify";
import { clearChoices, type PriceInput, writePrices } from "./quotes";
import { runWrite } from "./run";
import { SUPPLIER_MAY_ANSWER } from "./status";

// The supplier's side of a quote, reached with a link and no account, or
// from a supplier portal account. It reads and writes one quote: never the
// request's other suppliers, the internal notes or what was chosen. Of the
// people here it names only the buyer, as the order page does, so the
// supplier knows whom to ask. A cancelled quote answers the same 404 as an
// unknown link.

/**
 * Which quote: a link's row, or a portal account's choice. `id` is the
 * link, locked and marked answered; null from the portal. `supplierId`, from
 * the portal, must be the quote's own supplier, else the neutral 404.
 */
export type QuoteRef = Pick<ShareLinkRow, "workspaceId" | "recordId"> & {
  id?: string | null;
  supplierId?: string;
  /** The portal account that answers; kept in the history, shown nowhere. */
  portalAccountId?: string;
};

const answeredBy = (link: QuoteRef, name: string) => ({
  by: name,
  ...(link.portalAccountId ? { portalAccountId: link.portalAccountId } : {}),
});

type QuoteState = {
  quote: QuoteRow;
  rfq: RfqRow | null;
  lines: QuoteLineWithPrices[];
};

/** A quote that may be opened: asked for, and not taken back. */
export function isOpenable({ quote, rfq }: Pick<QuoteState, "quote" | "rfq">) {
  return (
    quote.status !== "draft" &&
    quote.status !== "cancelled" &&
    rfq?.status !== "cancelled" &&
    rfq?.status !== "draft"
  );
}

/** Answers are taken until the quote is settled or the request closes. */
export function mayAnswer({ quote, rfq }: Pick<QuoteState, "quote" | "rfq">) {
  return (
    SUPPLIER_MAY_ANSWER.has(quote.status) &&
    (rfq === null || rfq.status === "sent")
  );
}

async function viewOf(executor: Executor, state: QuoteState) {
  const { quote, rfq, lines } = state;
  // One after the other: they share the connection of one transaction.
  const company = await publicCompany(executor, quote.workspaceId);
  const [supplier] = await executor
    .select({ name: supplierTable.name })
    .from(supplierTable)
    .where(eq(supplierTable.id, quote.supplierId));
  const buyerId = rfq?.createdBy ?? quote.createdBy;
  const [buyer] = buyerId
    ? await executor
        .select({ name: userTable.name })
        .from(userTable)
        .where(eq(userTable.id, buyerId))
    : [];
  const { items, units } = await lineNames(executor, lines);
  const asked = rfq ? await loadRfqLines(executor, rfq.id) : [];
  const notes = new Map(asked.map((line) => [line.id, line.note]));
  const canAnswer = mayAnswer(state);
  return {
    company,
    supplierName: supplier?.name ?? "",
    buyerName: buyer?.name ?? null,
    number: rfq?.number ?? quote.number,
    title: rfq?.title ?? null,
    note: rfq?.supplierNotes ?? null,
    dueDate: rfq?.dueDate ?? null,
    requiredDate: rfq?.requiredDate ?? null,
    currency: quote.currency,
    currencyDigits: currencyDigits(quote.currency),
    // "closed" says only that the answer is final, not what was decided.
    status: !canAnswer
      ? ("closed" as const)
      : quote.status === "declined"
        ? ("declined" as const)
        : quote.status === "submitted"
          ? ("submitted" as const)
          : ("open" as const),
    canAnswer,
    answer: {
      submittedAt: quote.submittedAt,
      name: quote.submittedByName,
      reference: quote.supplierReference,
      validUntil: quote.validUntil,
      shippingCost: roundDecimal(quote.shippingCost, 4),
      note: quote.supplierNote,
    },
    lines: lines.map((line) => {
      const item = line.itemId ? items.get(line.itemId) : undefined;
      return {
        id: line.id,
        itemNumber: item ? itemNumber(item) : null,
        description: line.description,
        unitCode: line.unitId ? (units.get(line.unitId) ?? null) : null,
        note: line.rfqLineId ? (notes.get(line.rfqLineId) ?? null) : null,
        supplierPartNumber: line.supplierPartNumber,
        noBid: line.noBid,
        supplierNote: line.supplierNote,
        prices: line.prices.map((price) => ({
          quantity: roundDecimal(price.quantity),
          unitPrice:
            price.unitPrice === null ? null : roundDecimal(price.unitPrice),
          setupPrice: roundDecimal(price.setupPrice, 4),
          leadTimeDays: price.leadTimeDays,
        })),
      };
    }),
  };
}
export type PublicQuote = Awaited<ReturnType<typeof viewOf>>;

/** A record that is gone reads like a link that never was. */
function neutral(error: unknown): never {
  throw error instanceof HTTPException && error.status === 404
    ? shareLinkUnavailable()
    : error;
}

/** The quote a resolved link opens, or the neutral 404. */
export async function publicQuote(link: QuoteRef): Promise<PublicQuote> {
  return db.transaction(
    async (tx) => {
      const state = await readState(tx, link);
      return viewOf(tx, state);
    },
    // One picture of the quote, its request and its lines.
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}

async function readState(tx: Transaction, link: QuoteRef): Promise<QuoteState> {
  const row = await loadQuote(tx, link.workspaceId, link.recordId).catch(
    neutral,
  );
  if (link.supplierId !== undefined && row.supplierId !== link.supplierId) {
    throw shareLinkUnavailable();
  }
  const rfq = row.rfqId ? await loadRfq(tx, link.workspaceId, row.rfqId) : null;
  if (!isOpenable({ quote: row, rfq })) throw shareLinkUnavailable();
  return { quote: row, rfq, lines: await loadQuoteLines(tx, [row.id]) };
}

/**
 * Locks the request, the quote and then the link, and checks that an answer
 * is still welcome. 409 once the quote is settled or the request closed.
 */
async function lockForAnswer(context: PostingContext, link: QuoteRef) {
  const { tx } = context;
  const locked = await lockQuote(tx, link.workspaceId, link.recordId).catch(
    neutral,
  );
  if (
    link.supplierId !== undefined &&
    locked.quote.supplierId !== link.supplierId
  ) {
    throw shareLinkUnavailable();
  }
  if (link.id) await lockShareLink(context, link.id);
  if (!isOpenable(locked)) throw shareLinkUnavailable();
  if (!mayAnswer(locked)) {
    throw new HTTPException(409, {
      message: "This request is closed, so the answer can't change any more",
    });
  }
  const [supplier] = await tx
    .select({ name: supplierTable.name })
    .from(supplierTable)
    .where(eq(supplierTable.id, locked.quote.supplierId));
  return { ...locked, supplierName: supplier?.name ?? "" };
}

export type QuoteAnswer = {
  name: string;
  /** What the page showed the prices in. */
  currency: string;
  reference?: string | null;
  validUntil?: string | null;
  shippingCost?: string | null;
  note?: string | null;
  lines: readonly {
    lineId: string;
    noBid: boolean;
    supplierPartNumber?: string | null;
    note?: string | null;
    prices: readonly PriceInput[];
  }[];
};

const text = (value: string | null | undefined) => value?.trim() || null;

const linesChanged = () =>
  new HTTPException(409, {
    message: "The lines changed since you opened this page. Reload it",
  });

/** Each line's typed prices against the quantities it was asked for. */
function matchedPrices(
  line: QuoteLineWithPrices,
  answer: QuoteAnswer["lines"][number],
): PriceInput[] {
  if (answer.prices.length !== line.prices.length) throw linesChanged();
  return line.prices.map(({ quantity }) => {
    const typed = answer.prices.filter(
      (price) => compareDecimal(price.quantity, quantity) === 0,
    );
    const [price] = typed;
    if (!price || typed.length !== 1) throw linesChanged();
    return answer.noBid
      ? { quantity, unitPrice: null }
      : { ...price, quantity };
  });
}

/** Saves the supplier's whole answer; sending it again replaces it. */
export async function submitPublicQuote(
  link: QuoteRef,
  answer: QuoteAnswer,
): Promise<void> {
  await runWrite("Answering a quote", async (context) => {
    const { tx } = context;
    const { quote, rfq, supplierName } = await lockForAnswer(context, link);
    if (answer.currency !== quote.currency) {
      throw new HTTPException(409, {
        message: `The prices are asked in ${quote.currency} now. Reload the page`,
      });
    }
    const lines = await loadQuoteLines(tx, [quote.id]);
    const answers = new Map(answer.lines.map((line) => [line.lineId, line]));
    if (
      answers.size !== answer.lines.length ||
      answers.size !== lines.length ||
      lines.some((line) => !answers.has(line.id))
    ) {
      throw linesChanged();
    }
    if (
      answer.validUntil &&
      answer.validUntil < (await workspaceToday(quote.workspaceId, tx))
    ) {
      throw new HTTPException(400, {
        message: "validUntil: choose a day that is not over yet",
      });
    }
    let priced = 0;
    for (const line of lines) {
      const typed = answers.get(line.id);
      if (!typed) throw linesChanged();
      const prices = matchedPrices(line, typed);
      priced += prices.filter((price) => price.unitPrice !== null).length;
      await tx
        .update(supplierQuoteLineTable)
        .set({
          noBid: typed.noBid,
          supplierPartNumber: text(typed.supplierPartNumber),
          supplierNote: text(typed.note),
        })
        .where(eq(supplierQuoteLineTable.id, line.id));
      await writePrices(tx, line, prices);
    }
    if (priced === 0) {
      throw new HTTPException(422, {
        message: "Type at least one price, or decline the request",
      });
    }
    const name = answer.name.trim();
    await tx
      .update(supplierQuoteTable)
      .set({
        status: "submitted",
        supplierReference: text(answer.reference),
        validUntil: answer.validUntil ?? null,
        shippingCost: currencyAmount(
          answer.shippingCost ?? "0",
          quote.currency,
          "shippingCost",
        ),
        supplierNote: text(answer.note),
        declineReason: null,
        submittedAt: new Date(),
        submittedByName: name,
      })
      .where(eq(supplierQuoteTable.id, quote.id));
    if (link.id) await markShareLinkAnswered(context, link.id);
    await quoteHistory(tx, quote, "submitted", null, {
      ...answeredBy(link, name),
      ...(quote.submittedAt ? { again: true } : {}),
    });
    if (rfq) {
      await rfqHistory(tx, rfq, "quote_submitted", null, {
        supplier: supplierName,
      });
    }
    announce(context, { quote, rfq });
    context.afterCommit(() =>
      notifyQuoteAnswered({ quote, rfq, supplierName, declined: false }),
    );
  });
}

/** "We can't quote this time." Takes back an earlier answer. */
export async function declinePublicQuote(
  link: QuoteRef,
  input: { name: string; reason?: string | null },
): Promise<void> {
  await runWrite("Declining a quote", async (context) => {
    const { tx } = context;
    const { quote, rfq, supplierName } = await lockForAnswer(context, link);
    if (quote.status === "declined") return;
    const name = input.name.trim();
    await tx
      .update(supplierQuoteTable)
      .set({
        status: "declined",
        declineReason: text(input.reason),
        submittedByName: name,
      })
      .where(eq(supplierQuoteTable.id, quote.id));
    await clearChoices(tx, [quote.id]);
    if (link.id) await markShareLinkAnswered(context, link.id);
    await quoteHistory(tx, quote, "declined", null, answeredBy(link, name));
    if (rfq) {
      await rfqHistory(tx, rfq, "quote_declined", null, {
        supplier: supplierName,
      });
    }
    announce(context, { quote, rfq });
    context.afterCommit(() =>
      notifyQuoteAnswered({ quote, rfq, supplierName, declined: true }),
    );
  });
}

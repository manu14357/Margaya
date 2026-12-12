import { notifySystem } from "../notification/system";
import { memberIdsWith } from "../utils/member-ids-with";
import { type QuoteRow, quoteLabel } from "./core";

// Inbox notices about a quote, to its owner (or who created it). No amounts.

export const QUOTE_ANSWERED_TYPE = "sales_quote_answered";
export const QUOTE_EXPIRED_TYPE = "sales_quote_expired";

type NoticeQuote = Pick<
  QuoteRow,
  | "id"
  | "workspaceId"
  | "number"
  | "revision"
  | "ownerId"
  | "createdBy"
  | "status"
  | "answeredByName"
>;

async function notifyOwner(
  quote: NoticeQuote,
  input: {
    type: typeof QUOTE_ANSWERED_TYPE | typeof QUOTE_EXPIRED_TYPE;
    title: string;
    content: string;
    eventData?: Record<string, unknown>;
  },
) {
  const userId = quote.ownerId ?? quote.createdBy;
  if (!userId) return;
  // They may have left the workspace, or lost the right to see quotes.
  const readers = await memberIdsWith(quote.workspaceId, {
    sales_quote: ["read"],
  });
  if (!readers.includes(userId)) return;
  await notifySystem({
    userId,
    type: input.type,
    // English fallbacks for email and digests; the web renders the type.
    title: input.title,
    content: input.content,
    eventData: {
      workspaceId: quote.workspaceId,
      salesQuoteId: quote.id,
      quoteNumber: quoteLabel(quote),
      ...input.eventData,
    },
    resourceId: quote.workspaceId,
    resourceType: "workspace",
    actorId: null,
  });
}

const ANSWERS: Partial<Record<QuoteRow["status"], string>> = {
  accepted: "accepted",
  partly_accepted: "accepted in part",
  lost: "declined",
};

export function notifyQuoteAnswered(quote: NoticeQuote) {
  const answer = ANSWERS[quote.status] ?? "answered";
  return notifyOwner(quote, {
    type: QUOTE_ANSWERED_TYPE,
    title: `${quoteLabel(quote)} was ${answer}`,
    content: `${quote.answeredByName ?? "The customer"} answered the quote.`,
    eventData: {
      answer: quote.status,
      answeredBy: quote.answeredByName,
    },
  });
}

export function notifyQuoteExpired(quote: NoticeQuote) {
  return notifyOwner(quote, {
    type: QUOTE_EXPIRED_TYPE,
    title: `${quoteLabel(quote)} has expired`,
    content: "Its last day has passed and the customer didn't answer.",
  });
}

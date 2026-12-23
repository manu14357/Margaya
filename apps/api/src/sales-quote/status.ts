import type { SalesQuoteStatus } from "../database/schema";
import {
  allowedActions,
  canTransition,
  defineStatusMachine,
} from "../utils/posting";

// Pure rules of a quote: its status machine and the status it shows.

export const quoteMachine = defineStatusMachine({
  name: "sales_quote",
  states: [
    "draft",
    "sent",
    "accepted",
    "partly_accepted",
    "lost",
    "expired",
    "cancelled",
    "replaced",
  ],
  groups: {
    open: ["draft", "sent"],
    won: ["accepted", "partly_accepted"],
    done: ["lost", "expired", "cancelled", "replaced"],
  },
  actions: {
    edit: {
      from: ["draft"],
      to: "draft",
      permission: { sales_quote: ["update"] },
    },
    send: {
      from: ["draft"],
      to: "sent",
      permission: { sales_quote: ["send"], sales_price: ["read"] },
    },
    // Another email or link of a quote that is out already.
    share: {
      from: ["sent"],
      to: "sent",
      permission: { sales_quote: ["send"], sales_price: ["read"] },
    },
    accept: {
      from: ["sent"],
      to: "accepted",
      permission: { sales_quote: ["send"] },
    },
    lose: {
      from: ["sent", "expired"],
      to: "lost",
      permission: { sales_quote: ["send"] },
    },
    convert: {
      from: ["accepted", "partly_accepted"],
      to: "accepted",
      permission: { sales_quote: ["send"], sales_order: ["create"] },
    },
    revise: {
      from: ["sent", "accepted", "partly_accepted", "lost", "expired"],
      to: "replaced",
      permission: { sales_quote: ["create", "update"] },
    },
    cancel: {
      from: ["sent", "accepted", "partly_accepted", "expired"],
      to: "cancelled",
      permission: { sales_quote: ["update"] },
    },
    copy: {
      from: [
        "draft",
        "sent",
        "accepted",
        "partly_accepted",
        "lost",
        "expired",
        "cancelled",
        "replaced",
      ],
      to: "draft",
      permission: { sales_quote: ["create"] },
    },
    delete: {
      from: ["draft"],
      to: "draft",
      permission: { sales_quote: ["delete"] },
    },
  },
});
export type QuoteAction = keyof typeof quoteMachine.actions;

export type QuoteState = {
  status: SalesQuoteStatus;
  expiresOn: string | null;
};

/**
 * A sent quote is over the day after its last day, even before the daily job
 * says so. Every read and every check goes by this.
 */
export function effectiveStatus(
  quote: QuoteState,
  today: string,
): SalesQuoteStatus {
  return quote.status === "sent" &&
    quote.expiresOn !== null &&
    quote.expiresOn < today
    ? "expired"
    : quote.status;
}

/** What an order that stands no longer allows. */
const BLOCKED_BY_ORDER = new Set<QuoteAction>(["convert", "revise", "cancel"]);

export function quoteAllows(
  action: QuoteAction,
  status: SalesQuoteStatus,
  hasOrder: boolean,
): boolean {
  return (
    canTransition(quoteMachine, status, action) &&
    !(hasOrder && BLOCKED_BY_ORDER.has(action))
  );
}

export function allowedQuoteActions(
  status: SalesQuoteStatus,
  hasOrder: boolean,
  can: (permission: Record<string, string[]>) => boolean,
): QuoteAction[] {
  return (
    allowedActions(quoteMachine, status, can) as readonly QuoteAction[]
  ).filter((action) => quoteAllows(action, status, hasOrder));
}

/**
 * What a replaced revision goes back to when the draft that replaced it is
 * thrown away: what its own answer and last day say.
 */
export function statusBeforeReplaced(
  quote: { answeredAt: Date | null; expiresOn: string | null },
  lines: readonly { noQuote: boolean; kind: string; taken: boolean }[],
  today: string,
): SalesQuoteStatus {
  if (quote.answeredAt) {
    const taken = lines.filter((line) => line.taken).length;
    if (taken === 0) return "lost";
    return taken === lines.filter((line) => !line.noQuote).length
      ? "accepted"
      : "partly_accepted";
  }
  return effectiveStatus({ status: "sent", expiresOn: quote.expiresOn }, today);
}

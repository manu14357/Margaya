import type { RfqStatus, SupplierQuoteStatus } from "../database/schema";
import { defineStatusMachine } from "../utils/posting";

// The status machines of a request for quote and of one supplier's quote.

export const rfqMachine = defineStatusMachine({
  name: "rfq",
  states: ["draft", "sent", "closed", "cancelled"],
  groups: { open: ["draft", "sent"], done: ["closed", "cancelled"] },
  actions: {
    // Lines and suppliers.
    edit: { from: ["draft"], to: "draft", permission: { rfq: ["update"] } },
    send: { from: ["draft"], to: "sent", permission: { rfq: ["send"] } },
    // Suppliers can't answer any more; their page turns read-only.
    close: { from: ["sent"], to: "closed", permission: { rfq: ["update"] } },
    reopen: { from: ["closed"], to: "sent", permission: { rfq: ["send"] } },
    // Orders from the chosen quotes; the request closes with them.
    order: {
      from: ["sent"],
      to: "closed",
      permission: { rfq: ["send"], purchase_order: ["create"] },
    },
    cancel: {
      from: ["draft", "sent", "closed"],
      to: "cancelled",
      permission: { rfq: ["update"] },
    },
    delete: {
      from: ["draft", "cancelled"],
      to: "cancelled",
      permission: { rfq: ["delete"] },
    },
  },
});
export type RfqAction = keyof typeof rfqMachine.actions;

export const quoteMachine = defineStatusMachine({
  name: "supplier_quote",
  states: [
    "draft",
    "requested",
    "submitted",
    "declined",
    "active",
    "ordered",
    "cancelled",
  ],
  groups: {
    waiting: ["draft", "requested"],
    answered: ["submitted", "active"],
    done: ["ordered", "cancelled", "declined"],
  },
  actions: {
    edit: {
      from: ["draft", "requested", "submitted"],
      to: "draft",
      permission: { rfq: ["update"] },
    },
    // Asks the supplier, or asks again with a new link.
    send: {
      from: ["draft", "requested", "submitted", "declined"],
      to: "requested",
      permission: { rfq: ["send"] },
    },
    // Settles the numbers: from now on nobody changes them.
    accept: {
      from: ["draft", "requested", "submitted"],
      to: "active",
      permission: { rfq: ["update"] },
    },
    decline: {
      from: ["draft", "requested", "submitted"],
      to: "declined",
      permission: { rfq: ["update"] },
    },
    // Back to where it was: see reopenedQuoteStatus.
    reopen: {
      from: ["active", "declined", "cancelled"],
      to: "draft",
      permission: { rfq: ["update"] },
    },
    order: {
      from: ["submitted", "active"],
      to: "ordered",
      permission: { rfq: ["send"], purchase_order: ["create"] },
    },
    cancel: {
      from: ["draft", "requested", "submitted", "declined", "active"],
      to: "cancelled",
      permission: { rfq: ["update"] },
    },
    delete: {
      from: ["draft", "cancelled"],
      to: "cancelled",
      permission: { rfq: ["delete"] },
    },
  },
});
export type QuoteAction = keyof typeof quoteMachine.actions;

/** Statuses in which the supplier may still answer on their page. */
export const SUPPLIER_MAY_ANSWER: ReadonlySet<SupplierQuoteStatus> = new Set([
  "requested",
  "submitted",
  "declined",
]);

/** A reopened quote returns to what it was before it was settled. */
export function reopenedQuoteStatus(quote: {
  submittedAt: Date | null;
  rfqId: string | null;
}): SupplierQuoteStatus {
  if (quote.submittedAt) return "submitted";
  return quote.rfqId ? "requested" : "draft";
}

/**
 * Whether the quote's request still allows `action` on it. A quote without a
 * request answers only to its own status.
 */
export function requestAllows(
  action: QuoteAction,
  rfqStatus: RfqStatus | null,
): boolean {
  if (rfqStatus === null || rfqStatus === "sent") return true;
  // A draft request sends, and drops, its suppliers itself; a cancelled one
  // leaves only the history.
  return rfqStatus === "draft" ? action === "edit" : false;
}

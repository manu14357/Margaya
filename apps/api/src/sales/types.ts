// The Sales app's names, shared by the sales, sales-quote, sales-order and
// sales-invoice folders.

export const SALES_APP_KEY = "sales" as const;

/**
 * App-record types (history, links, search, files, PDFs). Quotes, orders and
 * invoices are also the keys of their numbering sequences.
 */
export const SALES_QUOTE_RECORD_TYPE = "sales_quote" as const;
export const SALES_ORDER_RECORD_TYPE = "sales_order" as const;
export const SALES_INVOICE_RECORD_TYPE = "sales_invoice" as const;
export const SALES_OPPORTUNITY_RECORD_TYPE = "sales_opportunity" as const;
export type SalesRecordType =
  | typeof SALES_QUOTE_RECORD_TYPE
  | typeof SALES_ORDER_RECORD_TYPE
  | typeof SALES_INVOICE_RECORD_TYPE
  | typeof SALES_OPPORTUNITY_RECORD_TYPE;

export const SALES_CHANGED_EVENT = "sales.changed" as const;

/** Published after any change open screens show; ids only, never prices. */
export type SalesChangedEvent = {
  workspaceId: string;
  recordType: SalesRecordType;
  recordId: string;
  /** Who can't see this project hears nothing. */
  projectId?: string | null;
};

/** Settings, reasons and sales rules: { workspaceId, userId, changed }. */
export const SALES_SETTINGS_EVENT = "sales.settings_changed" as const;

/** A deal was won or lost (or opened again); no value. */
export const OPPORTUNITY_EVENT = "sales_opportunity.outcome_changed" as const;
export type OpportunityEvent = {
  workspaceId: string;
  projectId: string;
  taskId: string;
  userId: string | null;
  from: "open" | "won" | "lost";
  to: "open" | "won" | "lost";
  customerId: string | null;
};

/** What activity, notifications, webhooks and rules hear about. */
export const SALES_EVENTS = {
  quoteSent: "sales_quote.sent",
  quoteAnswered: "sales_quote.answered",
  quoteExpired: "sales_quote.expired",
  orderCreated: "sales_order.created",
  orderConfirmed: "sales_order.confirmed",
  orderStatusChanged: "sales_order.status_changed",
  orderLate: "sales_order.late",
  // Drafts only.
  orderDeleted: "sales_order.deleted",
  invoiceSent: "sales_invoice.sent",
  invoicePaid: "sales_invoice.paid",
  invoiceVoided: "sales_invoice.voided",
} as const;
export type SalesEventName = (typeof SALES_EVENTS)[keyof typeof SALES_EVENTS];

/** No prices and no totals: these reach webhooks, rules and feeds. */
export type SalesEvent = {
  workspaceId: string;
  userId: string | null;
  record: {
    type: SalesRecordType;
    id: string;
    number: string;
    status: string;
  };
  customer: { id: string; number: string; name: string };
  changes?: Record<string, { old: string | null; new: string | null }>;
};

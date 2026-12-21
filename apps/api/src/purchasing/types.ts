// The Purchasing app's names, shared by the supplier, purchase-order and rfq
// folders.

export const PURCHASING_APP_KEY = "purchasing" as const;

/**
 * App-record types (history, links, search, scan, files, PDFs). Each is also
 * the key of its numbering sequence.
 */
export const SUPPLIER_RECORD_TYPE = "supplier" as const;
export const PURCHASE_ORDER_RECORD_TYPE = "purchase_order" as const;
export const RFQ_RECORD_TYPE = "rfq" as const;
export const SUPPLIER_QUOTE_RECORD_TYPE = "supplier_quote" as const;

export type PurchasingRecordType =
  | typeof SUPPLIER_RECORD_TYPE
  | typeof PURCHASE_ORDER_RECORD_TYPE
  | typeof RFQ_RECORD_TYPE
  | typeof SUPPLIER_QUOTE_RECORD_TYPE
  // Goods sent back to a supplier (supplier-return/).
  | "supplier_return";

/** Published after any purchasing change; ids only, never prices. */
export const PURCHASING_CHANGED_EVENT = "purchasing.changed" as const;
export type PurchasingChangedEvent = {
  workspaceId: string;
  recordType: PurchasingRecordType;
  recordId: string;
  /** An order's project: who can't see it hears nothing of the order. */
  projectId?: string | null;
};

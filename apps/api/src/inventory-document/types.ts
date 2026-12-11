import type {
  InventoryDocumentKind,
  InventoryDocumentStatus,
} from "../database/schema";

// Names and limits of the stock documents.

/** Why a document exists; shown on it and filtered by, never a rule. */
export const DOCUMENT_PURPOSES = [
  "supplier",
  "customer",
  "customer_return",
  "supplier_return",
  "production",
  "sample",
  "opening_stock",
  "kanban",
  "put_away",
  "picking",
  "other",
] as const;
export type DocumentPurpose = (typeof DOCUMENT_PURPOSES)[number];

/** The purposes a person may pick, per kind; the rest are set by the app. */
export const CHOOSABLE_PURPOSES: Record<
  InventoryDocumentKind,
  readonly DocumentPurpose[]
> = {
  receipt: ["supplier", "customer_return", "production", "other"],
  shipment: ["customer", "supplier_return", "sample", "other"],
  transfer: [],
  adjustment: [],
  issue: [],
};

/** How a quick adjustment reads its quantity. */
export const ADJUST_MODES = ["add", "remove", "set"] as const;
export type AdjustMode = (typeof ADJUST_MODES)[number];

export const MAX_DOCUMENT_LINES = 500;
export const MAX_SHORT_TEXT = 200;
export const MAX_LONG_TEXT = 4_000;
export const MAX_LIST_LIMIT = 100;
export const DEFAULT_LIST_LIMIT = 50;

/** Events besides STOCK_CHANGED: ids only, never quantities or prices. */
export const DOCUMENT_POSTED_EVENT = "inventory.document_posted" as const;
export const DOCUMENT_VOIDED_EVENT = "inventory.document_voided" as const;
export const DOCUMENT_CORRECTED_EVENT = "inventory.document_corrected" as const;
export const TRANSFER_SHIPPED_EVENT = "inventory.transfer_shipped" as const;
/** The admin's stock settings changed: the names of the fields, no values. */
export const DOCUMENT_SETTINGS_EVENT = "inventory.settings_changed" as const;
export type StockDocumentEvent = {
  workspaceId: string;
  documentId: string;
  number: string;
  kind: InventoryDocumentKind;
  status: InventoryDocumentStatus;
  siteId: string | null;
  toSiteId: string | null;
  itemIds: string[];
  userId: string | null;
};

export const DOCUMENT_NOT_FOUND = "Stock document not found";
export const LINE_NOT_FOUND = "Line not found";

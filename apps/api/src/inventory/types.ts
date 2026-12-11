import type { InventoryDocumentKind } from "../database/schema";

// The Inventory app's names, shared by its routes, services, record
// registrations and the Purchasing app.

export const INVENTORY_APP_KEY = "inventory" as const;

/** App-record types (history, links, search, scan). */
export const STOCK_DOCUMENT_RECORD_TYPE = "inventory_document" as const;
export const STOCK_COUNT_RECORD_TYPE = "inventory_count" as const;
export const KANBAN_RECORD_TYPE = "inventory_kanban" as const;

/** Approval policy types: a manual adjustment, and posting a count. */
export const ADJUSTMENT_APPROVAL_TYPE = "inventory_adjustment" as const;
export const COUNT_APPROVAL_TYPE = "inventory_count" as const;

/** The numbering sequence of each kind of stock document. */
export const DOCUMENT_SEQUENCE_KEYS = {
  receipt: "inventory_receipt",
  shipment: "inventory_shipment",
  transfer: "inventory_transfer",
  adjustment: "inventory_adjustment",
  issue: "inventory_issue",
} as const satisfies Record<InventoryDocumentKind, string>;
export const COUNT_SEQUENCE_KEY = "inventory_count" as const;
export const KANBAN_SEQUENCE_KEY = "inventory_kanban" as const;

/** Published by postStock after every stock change; ids, no quantities. */
export const STOCK_CHANGED_EVENT = "inventory.stock_changed" as const;
export type StockChangedEvent = {
  workspaceId: string;
  userId: string | null;
  itemIds: string[];
  siteIds: string[];
  binIds: string[];
};

/** Anything else in the app changed (a draft, a bin, a setting). */
export const INVENTORY_CHANGED_EVENT = "inventory.changed" as const;
export type InventoryChangedEvent = { workspaceId: string };

/** The history entry of an item whose planning at a site changed. */
export const STOCK_SETTINGS_CHANGED = "stock_settings_changed";

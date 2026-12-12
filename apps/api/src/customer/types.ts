// Customers and price lists, shared by the Sales and Service apps.

import type { AppKey } from "@margaya/apps";

/** Open while either of these is on. */
export const CUSTOMER_APP_KEYS = [
  "sales",
  "service",
] as const satisfies readonly AppKey[];

/** App-record type (history, links, search, files) and numbering sequence. */
export const CUSTOMER_RECORD_TYPE = "customer" as const;
export const PRICE_LIST_RECORD_TYPE = "price_list" as const;
export type CustomerRecordType =
  | typeof CUSTOMER_RECORD_TYPE
  | typeof PRICE_LIST_RECORD_TYPE;

export const CUSTOMER_CHANGED_EVENT = "customer.changed" as const;

/** Published after any change open screens show; ids only, never prices. */
export type CustomerChangedEvent = {
  workspaceId: string;
  recordType: CustomerRecordType;
  recordId: string;
  /** Who can't see this project hears nothing. */
  projectId?: string | null;
};

/** What webhooks and rules hear about. */
export const CUSTOMER_EVENTS = {
  created: "customer.created",
  updated: "customer.updated",
  deleted: "customer.deleted",
} as const;
export type CustomerEventName =
  (typeof CUSTOMER_EVENTS)[keyof typeof CUSTOMER_EVENTS];

/** No prices, no tax IDs, no contact details: these reach webhooks. */
export type CustomerEvent = {
  workspaceId: string;
  userId: string | null;
  customer: { id: string; number: string; name: string; status: string };
  /** The names of the fields that changed. */
  changed?: string[];
  changes?: { status?: { old: string; new: string } };
};

/** One import, for the audit log. */
export const CUSTOMER_IMPORTED_EVENT = "customer.imported" as const;
export type CustomerImportedEvent = {
  workspaceId: string;
  userId: string;
  created: number;
  updated: number;
};

/** For the audit log. Price changes are in the list's own history. */
export const PRICE_LIST_EVENT = "price_list.changed" as const;
export type PriceListEvent = {
  workspaceId: string;
  userId: string;
  priceListId: string;
  name: string;
  change: "created" | "updated" | "deleted";
};

export const MAX_CUSTOMER_NAME = 200;
export const MAX_SHORT_TEXT = 200;
export const MAX_NOTES = 5_000;
export const MAX_CONTACTS = 200;
export const MAX_ADDRESSES = 200;
export const MAX_IMPORT_ROWS = 5_000;
export const MAX_IMPORT_BYTES = 2 * 1024 * 1024;
export const MAX_PRICE_BREAKS = 50;

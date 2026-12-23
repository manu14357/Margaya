import type { AppKey } from "@margaya/apps";
import {
  CONTROLLED_DOCUMENT_KINDS,
  CUSTOMER_STATUSES,
  WORK_ORDER_PRIORITIES,
} from "../database/schema";

// The app lists that have saved views and a bulk "change one field". Each
// list names the apps that open it (any one of them), the right to read it
// and the right that changes its records.
//
// A bulk field is sent to the record's own update route, row by row, as the
// caller (bulk.ts), so every row gets that route's permission, project,
// state and app checks, its validation, history, events and audit log.
// Money (prices, costs, amounts, tax) is never a bulk field.

export const LIST_KEYS = [
  "items",
  "purchase-orders",
  "sales-orders",
  "work-orders",
  "sales-quotes",
  "sales-invoices",
  "suppliers",
  "customers",
  "controlled-documents",
] as const;
export type ListKey = (typeof LIST_KEYS)[number];

/** member: a workspace member's id; day: YYYY-MM-DD; choice: one of `options`. */
export type BulkValueKind = "member" | "day" | "choice";

export type BulkField = {
  kind: BulkValueKind;
  /** Whether the field may be cleared (value null). */
  clearable: boolean;
  options?: readonly string[];
  method: "PATCH" | "POST";
  /** The record's own route below /api. */
  path: (workspaceId: string, id: string) => string;
  body: (value: string | null) => Record<string, unknown>;
};

export type ListDefinition = {
  /** The list opens while any of these apps is on. */
  apps: readonly AppKey[];
  read: Record<string, string[]>;
  update: Record<string, string[]>;
  bulk: Readonly<Record<string, BulkField>>;
};

const seg = encodeURIComponent;

const field = (
  kind: BulkValueKind,
  path: BulkField["path"],
  key: string,
  extra: Partial<BulkField> = {},
): BulkField => ({
  kind,
  clearable: true,
  method: "PATCH",
  path,
  body: (value) => ({ [key]: value }),
  ...extra,
});

const purchaseOrder = (ws: string, id: string) =>
  `/purchasing/${seg(ws)}/orders/${seg(id)}`;
const salesOrder = (ws: string, id: string) =>
  `/sales/${seg(ws)}/orders/${seg(id)}`;
const workOrder = (ws: string, id: string) =>
  `/production/${seg(ws)}/orders/${seg(id)}`;
const salesQuote = (ws: string, id: string) =>
  `/sales/${seg(ws)}/quotes/${seg(id)}`;
const salesInvoice = (ws: string, id: string) =>
  `/sales/${seg(ws)}/invoices/${seg(id)}`;
const customer = (ws: string, id: string) =>
  `/customers/${seg(ws)}/customers/${seg(id)}`;
const document = (_ws: string, id: string) =>
  `/quality/controlled-document/${seg(id)}`;

export const LISTS: Readonly<Record<ListKey, ListDefinition>> = {
  // Items keep their own "Change selected" (category, supply, tracking,
  // active), which checks its warnings for all chosen items at once.
  items: {
    apps: ["items"],
    read: { item: ["read"] },
    update: { item: ["update"] },
    bulk: {},
  },
  "purchase-orders": {
    apps: ["purchasing"],
    read: { purchase_order: ["read"] },
    update: { purchase_order: ["update"] },
    bulk: {
      buyerId: field("member", purchaseOrder, "buyerId"),
      requiredDate: field("day", purchaseOrder, "requiredDate"),
    },
  },
  "sales-orders": {
    apps: ["sales"],
    read: { sales_order: ["read"] },
    update: { sales_order: ["update"] },
    bulk: {
      ownerId: field("member", salesOrder, "ownerId"),
      promisedDate: field("day", salesOrder, "promisedDate"),
    },
  },
  "work-orders": {
    apps: ["production"],
    read: { work_order: ["read"] },
    update: { work_order: ["update"] },
    bulk: {
      priority: field("choice", workOrder, "priority", {
        clearable: false,
        options: WORK_ORDER_PRIORITIES,
      }),
      startDate: field("day", workOrder, "startDate"),
      dueDate: field("day", workOrder, "dueDate"),
    },
  },
  "sales-quotes": {
    apps: ["sales"],
    read: { sales_quote: ["read"] },
    update: { sales_quote: ["update"] },
    bulk: {
      ownerId: field("member", salesQuote, "ownerId"),
      expiresOn: field("day", salesQuote, "expiresOn"),
    },
  },
  // Sales invoices and service invoices are one list of records.
  "sales-invoices": {
    apps: ["sales", "service"],
    read: { sales_invoice: ["read"] },
    update: { sales_invoice: ["update"] },
    bulk: {
      dueDate: field("day", salesInvoice, "dueDate", { clearable: false }),
    },
  },
  // A supplier's status moves through approval, one supplier at a time.
  suppliers: {
    apps: ["purchasing"],
    read: { supplier: ["read"] },
    update: { supplier: ["update"] },
    bulk: {},
  },
  customers: {
    apps: ["sales", "service"],
    read: { customer: ["read"] },
    update: { customer: ["update"] },
    bulk: {
      status: field("choice", customer, "status", {
        clearable: false,
        options: CUSTOMER_STATUSES,
        method: "POST",
        path: (ws, id) => `${customer(ws, id)}/status`,
      }),
      ownerId: field("member", customer, "ownerId"),
    },
  },
  "controlled-documents": {
    apps: ["quality"],
    read: { controlled_document: ["read"] },
    update: { controlled_document: ["update"] },
    bulk: {
      ownerId: field("member", document, "ownerId"),
      kind: field("choice", document, "kind", {
        clearable: false,
        options: CONTROLLED_DOCUMENT_KINDS,
      }),
    },
  },
};

export function isListKey(value: unknown): value is ListKey {
  return LIST_KEYS.some((key) => key === value);
}

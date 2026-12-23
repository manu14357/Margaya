import type { AppKey } from "@margaya/apps";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import type { ShareLinkKind } from "../database/schema";
import type { Transaction } from "../utils/posting";
import { isWorkspaceAppEnabled } from "../workspace-app/gate";

// What a share link can open. Each kind names its page, its record and the
// apps it belongs to; each record type registers who may share it and when.
// Permissions, the app check and the record's own state stay with the folder
// that owns the record.

type PermissionMap = Record<string, string[]>;

/** Where each kind opens in the web app, and the record it is about. */
export const SHARE_LINK_TARGETS: Record<
  ShareLinkKind,
  {
    path: string;
    recordType: string;
    /** The link works while one of these is on. */
    apps: readonly [AppKey, ...AppKey[]];
  }
> = {
  supplier_quote: {
    path: "/supplier-quote",
    recordType: "supplier_quote",
    apps: ["purchasing"],
  },
  po_ack: {
    path: "/order-confirmation",
    recordType: "purchase_order",
    apps: ["purchasing"],
  },
  sales_quote: {
    path: "/quote",
    recordType: "sales_quote",
    apps: ["sales"],
  },
  order_status: {
    path: "/order-status",
    recordType: "sales_order",
    apps: ["sales"],
  },
  service_status: {
    path: "/service-status",
    recordType: "service_job",
    apps: ["service"],
  },
  service_estimate: {
    path: "/service-estimate",
    recordType: "service_job",
    apps: ["service"],
  },
  portal: {
    path: "/customer-portal",
    recordType: "customer",
    apps: ["sales", "service"],
  },
  scar: {
    path: "/scar",
    recordType: "supplier_car",
    apps: ["quality"],
  },
};

export const SHARED_RECORD_TYPES = [
  "supplier_quote",
  "purchase_order",
  "sales_quote",
  "sales_order",
  "service_job",
  "customer",
  "supplier_car",
] as const;
export type SharedRecordType = (typeof SHARED_RECORD_TYPES)[number];

export type SharedRecordRef = { workspaceId: string; recordId: string };

export type SharedRecord = {
  /** Who sees its links, and who makes and turns them off. */
  read: PermissionMap;
  share: PermissionMap;
  /**
   * Whether the page of this kind shows prices the caller may not see; a
   * link is never a way around that right. `showPrices` is the link's own
   * setting, for the kinds in OPTIONAL_PRICE_KINDS.
   */
  showsHiddenPrices: (
    c: Context,
    kind: ShareLinkKind,
    showPrices: boolean,
  ) => Promise<boolean>;
  /**
   * The record's project, for the hint about a change to its links; null
   * without one. 404 when the caller can't see the record; a record in a
   * project may also refuse when the caller's project role withholds
   * `right` (its `read` or `share` permission).
   */
  projectOf: (
    c: Context,
    ref: SharedRecordRef,
    right: "read" | "share",
  ) => Promise<string | null>;
  /**
   * Locks the record and checks a person outside may be shown it now: 404
   * for another workspace's record, 422 when it isn't ready or is finished.
   */
  lockShareable: (
    tx: Transaction,
    ref: SharedRecordRef & { kind: ShareLinkKind },
  ) => Promise<{
    contact: { name: string | null; email: string | null } | null;
  }>;
  /** Runs in the transaction that made the link. */
  afterCreate?: (
    tx: Transaction,
    ref: SharedRecordRef & { kind: ShareLinkKind; userId: string },
  ) => Promise<void>;
  /** After the commit: tells open screens. */
  publish: (
    ref: SharedRecordRef & { projectId: string | null },
  ) => Promise<unknown>;
  /** Days a new link lives when nobody says; the app's own setting. */
  defaultDays: (tx: Transaction, workspaceId: string) => Promise<number | null>;
};

const records = new Map<SharedRecordType, SharedRecord>();

export function registerSharedRecord(
  type: SharedRecordType,
  record: SharedRecord,
) {
  records.set(type, record);
}

export function sharedRecord(type: SharedRecordType): SharedRecord {
  const record = records.get(type);
  if (!record) {
    throw new HTTPException(422, { message: `A ${type} can't be shared` });
  }
  return record;
}

export function isSharedRecordType(value: unknown): value is SharedRecordType {
  return (SHARED_RECORD_TYPES as readonly unknown[]).includes(value);
}

/** The kinds of link a record type has; the first is the usual one. */
export const SHARED_RECORD_KINDS: Record<
  SharedRecordType,
  readonly [ShareLinkKind, ...ShareLinkKind[]]
> = {
  supplier_quote: ["supplier_quote"],
  purchase_order: ["po_ack"],
  sales_quote: ["sales_quote"],
  sales_order: ["order_status"],
  service_job: ["service_status", "service_estimate"],
  customer: ["portal"],
  supplier_car: ["scar"],
};

/** The kinds whose page has prices only when the link says so. */
export const OPTIONAL_PRICE_KINDS: ReadonlySet<ShareLinkKind> = new Set([
  "order_status",
  "portal",
]);

/** Whether one of the apps the kind belongs to is on. */
export async function isLinkKindOn(
  workspaceId: string,
  kind: ShareLinkKind,
): Promise<boolean> {
  for (const key of SHARE_LINK_TARGETS[kind].apps) {
    if (await isWorkspaceAppEnabled(workspaceId, key)) return true;
  }
  return false;
}

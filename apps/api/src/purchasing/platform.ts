// The Purchasing app's door to the shared platform frame, used by the
// supplier, purchase-order and rfq folders.

import type { Context } from "hono";
import { publishEvent } from "../events";
import { registerSequence } from "../numbering/definitions";
import { createRateLimiter, enforceRateLimits } from "../utils/rate-limit";
import { hasWorkspacePermission } from "../utils/require-workspace-permission";
import {
  isWorkspaceAppEnabled,
  requireWorkspaceApp,
} from "../workspace-app/gate";
import {
  PURCHASE_ORDER_RECORD_TYPE,
  PURCHASING_APP_KEY,
  PURCHASING_CHANGED_EVENT,
  type PurchasingChangedEvent,
  RFQ_RECORD_TYPE,
  SUPPLIER_QUOTE_RECORD_TYPE,
  SUPPLIER_RECORD_TYPE,
} from "./types";

export { raiseSequencePastNumber, takeNextNumber } from "../numbering/service";
export { recordEvent } from "../record-event";
export { removeRecordData } from "../record-link/service";

for (const [key, prefix] of [
  [SUPPLIER_RECORD_TYPE, "SU-"],
  [PURCHASE_ORDER_RECORD_TYPE, "PO-"],
  [RFQ_RECORD_TYPE, "RFQ-"],
  [SUPPLIER_QUOTE_RECORD_TYPE, "SQ-"],
] as const) {
  registerSequence({ key, appKey: PURCHASING_APP_KEY, prefix, padding: 5 });
}

/** Route middleware: 403 APP_DISABLED while the Purchasing app is off. */
export const requirePurchasingApp = () =>
  requireWorkspaceApp(PURCHASING_APP_KEY);

export function isPurchasingAppOn(workspaceId: string): Promise<boolean> {
  return isWorkspaceAppEnabled(workspaceId, PURCHASING_APP_KEY);
}

/** After the commit: tells open clients to refetch the record. */
export function publishPurchasingChange(event: PurchasingChangedEvent) {
  return publishEvent(PURCHASING_CHANGED_EVENT, event);
}

const SUPPLIER_EMAILS = createRateLimiter({
  name: "supplier-email",
  windowSeconds: 60 * 60,
  max: 200,
});

/**
 * Counts one email to a supplier, an order or a quote request, against the
 * workspace's hour; 429 above it.
 */
export function limitSupplierEmails(workspaceId: string): Promise<void> {
  return enforceRateLimits([[SUPPLIER_EMAILS, workspaceId]]);
}

/**
 * Whether the caller sees purchase prices: people who write orders, and
 * people who see costs. Everyone else gets null in every price and total
 * field; the field stays, so the client can say it is hidden.
 */
export async function maySeePrices(c: Context): Promise<boolean> {
  return (
    (await hasWorkspacePermission(c, { purchase_order: ["update"] })) ||
    (await hasWorkspacePermission(c, { cost: ["read"] }))
  );
}

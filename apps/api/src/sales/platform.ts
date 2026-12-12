// The Sales app's door to the shared platform frame. Every folder of the
// app goes through these names.

import type { Context } from "hono";
import { publishEvent } from "../events";
import { registerSequence } from "../numbering/definitions";
import { hasWorkspacePermission } from "../utils/require-workspace-permission";
import {
  isWorkspaceAppEnabled,
  requireWorkspaceApp,
} from "../workspace-app/gate";
import {
  SALES_APP_KEY,
  SALES_CHANGED_EVENT,
  SALES_INVOICE_RECORD_TYPE,
  SALES_ORDER_RECORD_TYPE,
  SALES_QUOTE_RECORD_TYPE,
  type SalesChangedEvent,
  type SalesEvent,
  type SalesEventName,
} from "./types";

export { raiseSequencePastNumber, takeNextNumber } from "../numbering/service";
export { recordEvent } from "../record-event";
export { removeRecordData } from "../record-link/service";

for (const [key, prefix] of [
  [SALES_QUOTE_RECORD_TYPE, "QT-"],
  [SALES_ORDER_RECORD_TYPE, "SO-"],
  [SALES_INVOICE_RECORD_TYPE, "INV-"],
] as const) {
  registerSequence({ key, appKey: SALES_APP_KEY, prefix, padding: 5 });
}

/** Route middleware: 403 APP_DISABLED while the Sales app is off. */
export const requireSalesApp = () => requireWorkspaceApp(SALES_APP_KEY);

export function isSalesAppOn(workspaceId: string): Promise<boolean> {
  return isWorkspaceAppEnabled(workspaceId, SALES_APP_KEY);
}

/** After the commit: tells open clients to refetch. */
export function publishSalesChange(event: SalesChangedEvent) {
  return publishEvent(SALES_CHANGED_EVENT, event);
}

/** After the commit: tells activity, webhooks, notifications and rules. */
export function publishSalesEvent(name: SalesEventName, event: SalesEvent) {
  return publishEvent(name, event);
}

/** Prices, totals and price lists: sales_price:read. */
export function maySeeSalesPrices(c: Context): Promise<boolean> {
  return hasWorkspacePermission(c, { sales_price: ["read"] });
}

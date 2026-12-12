// The customer folder's door to the shared platform frame.

import type { Context, Next } from "hono";
import { HTTPException } from "hono/http-exception";
import { publishEvent } from "../events";
import { registerSequence } from "../numbering/definitions";
import { isWorkspaceAppEnabled } from "../workspace-app/gate";
import {
  CUSTOMER_APP_KEYS,
  CUSTOMER_CHANGED_EVENT,
  CUSTOMER_RECORD_TYPE,
  type CustomerChangedEvent,
  type CustomerEvent,
  type CustomerEventName,
} from "./types";

export { raiseSequencePastNumber, takeNextNumber } from "../numbering/service";
export { recordEvent } from "../record-event";
export { removeRecordData } from "../record-link/service";

registerSequence({
  key: CUSTOMER_RECORD_TYPE,
  appKey: "sales",
  otherAppKeys: ["service"],
  prefix: "CU-",
  padding: 5,
});

/** Whether Sales or Service is on. */
export async function areCustomersOn(workspaceId: string): Promise<boolean> {
  for (const key of CUSTOMER_APP_KEYS) {
    if (await isWorkspaceAppEnabled(workspaceId, key)) return true;
  }
  return false;
}

/** Route middleware: 403 APP_DISABLED while both Sales and Service are off. */
export function requireCustomers() {
  return async (c: Context, next: Next) => {
    const workspaceId = c.get("workspaceId") as string | undefined;
    if (!workspaceId || !(await areCustomersOn(workspaceId))) {
      const message = "Turn on Sales or Service to use customers.";
      throw new HTTPException(403, {
        message,
        res: new Response(
          JSON.stringify({ code: "APP_DISABLED", appKey: "sales", message }),
          { status: 403, headers: { "Content-Type": "application/json" } },
        ),
      });
    }
    return next();
  };
}

/** After the commit: tells open clients to refetch. */
export function publishCustomerChange(event: CustomerChangedEvent) {
  return publishEvent(CUSTOMER_CHANGED_EVENT, event);
}

/** After the commit: tells webhooks, the audit log and rules. */
export function publishCustomerEvent(
  name: CustomerEventName,
  event: CustomerEvent,
) {
  return publishEvent(name, event);
}

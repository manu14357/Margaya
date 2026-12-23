import type { AuditAction } from "../audit-log/actions";
import { recordAudit, trackAudit } from "../audit-log/record";
import { subscribeToEvent } from "../events";
import {
  SALES_EVENTS,
  SALES_QUOTE_RECORD_TYPE,
  type SalesEvent,
} from "../sales/types";

// The audit log keeps which quote went out and how it was answered: the
// number and the statuses, never an amount. The rest is in the quote's own
// history.

const AUDITED = {
  [SALES_EVENTS.quoteSent]: "sales_quote.sent",
  [SALES_EVENTS.quoteAnswered]: "sales_quote.answered",
} as const satisfies Record<string, AuditAction>;

for (const [eventName, action] of Object.entries(AUDITED)) {
  void subscribeToEvent<SalesEvent>(eventName, async (event) => {
    await trackAudit(() =>
      recordAudit({
        workspaceId: event.workspaceId,
        action,
        target: {
          type: SALES_QUOTE_RECORD_TYPE,
          id: event.record.id,
          label: event.record.number,
        },
        metadata: {
          from: event.changes?.status?.old ?? null,
          to: event.record.status,
        },
        // Null: the customer answered on the quote's page.
        actor: { userId: event.userId },
      }),
    );
  });
}

import type { AuditAction } from "../audit-log/actions";
import { recordAudit, trackAudit } from "../audit-log/record";
import { subscribeToEvent } from "../events";
import { SALES_EVENTS, type SalesEvent } from "../sales/types";

// The audit log keeps who sent, settled or voided which invoice: the number
// and statuses, never an amount.

const AUDITED = [
  SALES_EVENTS.invoiceSent,
  SALES_EVENTS.invoicePaid,
  SALES_EVENTS.invoiceVoided,
] as const satisfies readonly AuditAction[];

for (const action of AUDITED) {
  void subscribeToEvent<SalesEvent>(action, (data) =>
    trackAudit(() =>
      recordAudit({
        workspaceId: data.workspaceId,
        action,
        target: {
          type: data.record.type,
          id: data.record.id,
          label: data.record.number,
        },
        metadata: {
          customer: data.customer.name,
          from: data.changes?.status?.old ?? null,
          to: data.record.status,
        },
        actor: { userId: data.userId },
      }),
    ),
  );
}

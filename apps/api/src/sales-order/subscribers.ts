import type { AuditAction } from "../audit-log/actions";
import { recordAudit, trackAudit } from "../audit-log/record";
import { subscribeToEvent } from "../events";
import {
  SALES_EVENTS,
  SALES_ORDER_RECORD_TYPE,
  type SalesEvent,
} from "../sales/types";
import { onApprovalEnded } from "./decision";

// Side effects of sales order events: an approval decision confirms its
// order or sends it back, and the audit log keeps who moved which order, with
// the number and the statuses, never an amount.

void subscribeToEvent<{
  requestId?: string;
  userId?: string;
  outcome?: string;
}>("task.approval_resolved", (data) =>
  onApprovalEnded({ ...data, outcome: data.outcome ?? "rejected" }),
);

void subscribeToEvent<{ requestId?: string; userId?: string }>(
  "task.approval_cancelled",
  (data) => onApprovalEnded({ ...data, outcome: "cancelled" }),
);

const AUDITED = {
  [SALES_EVENTS.orderConfirmed]: "sales_order.confirmed",
  [SALES_EVENTS.orderStatusChanged]: "sales_order.status_changed",
  [SALES_EVENTS.orderDeleted]: "sales_order.deleted",
} as const satisfies Record<string, AuditAction>;

for (const [eventName, action] of Object.entries(AUDITED)) {
  void subscribeToEvent<SalesEvent>(eventName, async (event) => {
    await trackAudit(() =>
      recordAudit({
        workspaceId: event.workspaceId,
        action,
        target: {
          type: SALES_ORDER_RECORD_TYPE,
          id: event.record.id,
          label: event.record.number,
        },
        metadata: {
          from: event.changes?.status?.old ?? null,
          to: event.record.status,
        },
        actor: { userId: event.userId },
      }),
    );
  });
}

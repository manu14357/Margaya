import type { AuditAction } from "../audit-log/actions";
import { recordAudit, trackAudit } from "../audit-log/record";
import { subscribeToEvent } from "../events";
import { PURCHASE_ORDER_RECORD_TYPE } from "../purchasing/types";
import { onApprovalEnded } from "./decision";

// Side effects of purchase order events: an approval decision releases its
// order or sends it back, and the audit log keeps who moved which order,
// with ids, the number and statuses, never an amount.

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
  "purchase_order.status_changed": "purchase_order.status_changed",
  "purchase_order.sent": "purchase_order.sent",
  "purchase_order.deleted": "purchase_order.deleted",
} as const satisfies Record<string, AuditAction>;

const str = (value: unknown): string | null =>
  typeof value === "string" && value ? value : null;

for (const [eventName, action] of Object.entries(AUDITED)) {
  void subscribeToEvent<Record<string, unknown>>(eventName, async (data) => {
    const workspaceId = str(data.workspaceId);
    const orderId = str(data.purchaseOrderId);
    if (!workspaceId || !orderId) return;
    await trackAudit(() =>
      recordAudit({
        workspaceId,
        action,
        target: {
          type: PURCHASE_ORDER_RECORD_TYPE,
          id: orderId,
          label: str(data.number),
        },
        metadata: {
          projectId: str(data.projectId),
          from: str(data.from),
          to: str(data.to),
        },
        actor: { userId: str(data.userId) },
      }),
    );
  });
}

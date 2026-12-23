import type { AuditAction } from "../audit-log/actions";
import { recordAudit, trackAudit } from "../audit-log/record";
import { subscribeToEvent } from "../events";
import { STOCK_COUNT_RECORD_TYPE } from "../inventory/types";
import { onApprovalResolved } from "./lifecycle";
import {
  COUNT_CANCELLED_EVENT,
  COUNT_POSTED_EVENT,
  type CountEvent,
} from "./types";

// Side effects of stock counts: the approval's answer moves the count on,
// and posting or cancelling one is written to the audit log with ids and
// numbers of lines, never quantities.

type ApprovalEvent = { requestId?: string; userId?: string; outcome?: string };

void subscribeToEvent<ApprovalEvent>(
  "task.approval_resolved",
  onApprovalResolved,
);
void subscribeToEvent<ApprovalEvent>("task.approval_cancelled", (data) =>
  onApprovalResolved({ ...data, outcome: "cancelled" }),
);

for (const action of [
  COUNT_POSTED_EVENT,
  COUNT_CANCELLED_EVENT,
] as const satisfies readonly AuditAction[]) {
  void subscribeToEvent<CountEvent>(action, async (data) => {
    if (!data.workspaceId || !data.countId) return;
    await trackAudit(() =>
      recordAudit({
        workspaceId: data.workspaceId,
        action,
        target: {
          type: STOCK_COUNT_RECORD_TYPE,
          id: data.countId,
          label: data.number,
        },
        metadata: {
          siteId: data.siteId,
          lines: data.lines ?? null,
          changed: data.changed ?? null,
        },
        actor: { userId: data.userId },
      }),
    );
  });
}

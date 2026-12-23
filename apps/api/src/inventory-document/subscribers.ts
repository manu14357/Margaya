import type { AuditAction } from "../audit-log/actions";
import { recordAudit, trackAudit } from "../audit-log/record";
import { subscribeToEvent } from "../events";
import { STOCK_DOCUMENT_RECORD_TYPE } from "../inventory/types";
import { onApprovalEnded } from "./approval";
import { onInspectionDone } from "./inspection";
import {
  DOCUMENT_CORRECTED_EVENT,
  DOCUMENT_POSTED_EVENT,
  DOCUMENT_SETTINGS_EVENT,
  DOCUMENT_VOIDED_EVENT,
  type StockDocumentEvent,
  TRANSFER_SHIPPED_EVENT,
} from "./types";

// What other parts of the app do to stock documents, and the audit entries
// of the documents themselves: ids and numbers of records, never quantities.

type ApprovalEvent = { requestId?: string; userId?: string; outcome?: string };

void subscribeToEvent<ApprovalEvent>("task.approval_resolved", (data) =>
  onApprovalEnded({ ...data, outcome: data.outcome ?? "rejected" }),
);
void subscribeToEvent<ApprovalEvent>("task.approval_cancelled", (data) =>
  onApprovalEnded({ ...data, outcome: "cancelled" }),
);

type InspectionEvent = { runId?: string; userId?: string };
void subscribeToEvent<InspectionEvent>(
  "inspection.completed",
  onInspectionDone,
);
void subscribeToEvent<InspectionEvent>("inspection.amended", onInspectionDone);

for (const action of [
  DOCUMENT_POSTED_EVENT,
  TRANSFER_SHIPPED_EVENT,
  DOCUMENT_VOIDED_EVENT,
  DOCUMENT_CORRECTED_EVENT,
] as const satisfies readonly AuditAction[]) {
  void subscribeToEvent<StockDocumentEvent>(action, async (data) => {
    if (!data.workspaceId || !data.documentId) return;
    await trackAudit(() =>
      recordAudit({
        workspaceId: data.workspaceId,
        action,
        target: {
          type: STOCK_DOCUMENT_RECORD_TYPE,
          id: data.documentId,
          label: data.number,
        },
        metadata: {
          kind: data.kind,
          siteId: data.siteId,
          toSiteId: data.toSiteId,
          items: data.itemIds.length,
        },
        actor: { userId: data.userId },
      }),
    );
  });
}

void subscribeToEvent<{
  workspaceId?: string;
  userId?: string;
  changed?: string[];
}>(DOCUMENT_SETTINGS_EVENT, async ({ workspaceId, userId, changed }) => {
  if (!workspaceId) return;
  await trackAudit(() =>
    recordAudit({
      workspaceId,
      action: DOCUMENT_SETTINGS_EVENT,
      target: { type: "workspace", id: workspaceId, label: null },
      metadata: { changed: changed ?? [] },
      actor: { userId: userId ?? null },
    }),
  );
});

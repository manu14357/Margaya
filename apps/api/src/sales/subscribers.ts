import { recordAudit, trackAudit } from "../audit-log/record";
import { subscribeToEvent } from "../events";
import { usersWhoCanSeeProject } from "../project/visibility";
import { memberIdsWith } from "../utils/member-ids-with";
import { broadcastToUser } from "../ws";
import { syncOpportunities } from "./pipeline";
import {
  SALES_CHANGED_EVENT,
  SALES_SETTINGS_EVENT,
  type SalesChangedEvent,
  type SalesRecordType,
} from "./types";

// The Sales app's realtime hint: SALES_CHANGED with ids, never a price, a cost or a
// person's details, to members who may read that kind of record and see its
// project, when it has one.

const READ_PERMISSION: Record<
  SalesRecordType,
  Record<string, readonly string[]>
> = {
  sales_quote: { sales_quote: ["read"] },
  sales_order: { sales_order: ["read"] },
  sales_invoice: { sales_invoice: ["read"] },
  sales_opportunity: { sales_quote: ["read"] },
};

void subscribeToEvent<SalesChangedEvent>(SALES_CHANGED_EVENT, async (data) => {
  const needed = data && READ_PERMISSION[data.recordType];
  if (!needed) return;
  const hint = {
    type: "SALES_CHANGED",
    workspaceId: data.workspaceId,
    recordType: data.recordType,
    recordId: data.recordId,
  };
  const readers = await memberIdsWith(data.workspaceId, needed);
  for (const userId of data.projectId
    ? await usersWhoCanSeeProject(data.projectId, readers)
    : readers) {
    broadcastToUser(userId, hint);
  }
});

// Settings, reasons and rules touch no single record: everyone who reads
// quotes refetches, and the audit log keeps the names of what changed.
void subscribeToEvent<{
  workspaceId?: string;
  userId?: string;
  changed?: string[];
}>(SALES_SETTINGS_EVENT, async ({ workspaceId, userId, changed }) => {
  if (!workspaceId) return;
  const hint = { type: "SALES_CHANGED", workspaceId };
  const readers = await memberIdsWith(workspaceId, { sales_quote: ["read"] });
  for (const reader of readers) broadcastToUser(reader, hint);
  await trackAudit(() =>
    recordAudit({
      workspaceId,
      action: "sales.settings_changed",
      target: { type: "workspace", id: workspaceId, label: null },
      metadata: { changed: changed ?? [] },
      actor: { userId: userId ?? null },
    }),
  );
});

// The pipeline follows its tasks: a column is a stage, and a done or a
// cancelled one wins or loses the deal.
for (const event of [
  "task.created",
  "task.status_changed",
  "task.moved",
  "task.reopened",
  "task.deleted",
  "task.restored",
  "task.assignee_changed",
  "task.unassigned",
  "task.title_changed",
]) {
  void subscribeToEvent<{ taskId?: string; userId?: string | null }>(
    event,
    async (data) => {
      if (!data?.taskId) return;
      await syncOpportunities([data.taskId], data.userId ?? null);
    },
  );
}
void subscribeToEvent<{ taskIds?: string[]; userId?: string | null }>(
  "task.automation_applied",
  async (data) => {
    if (!data?.taskIds?.length) return;
    await syncOpportunities(data.taskIds, data.userId ?? null);
  },
);

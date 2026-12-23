import { and, asc, eq, ne } from "drizzle-orm";
import { recordAudit, trackAudit } from "../audit-log/record";
import db from "../database";
import { itemTable } from "../database/schema";
import { subscribeToEvent } from "../events";
import { memberIdsWith } from "../utils/member-ids-with";
import { broadcastToUser } from "../ws";
import { onSupplierApprovalEnded } from "./approval";
import { copySupplierItems } from "./supplier-items";

// Side effects of supplier events: the task's approval decides the
// supplier's, a new item revision keeps its suppliers, settings changes
// reach open screens, and the audit log keeps who changed what (numbers and
// statuses, never prices, notes or tax IDs).

void subscribeToEvent<{
  requestId?: string;
  userId?: string;
  outcome?: string;
}>("task.approval_resolved", onSupplierApprovalEnded);

void subscribeToEvent<{ requestId?: string; userId?: string }>(
  "task.approval_cancelled",
  (data) =>
    onSupplierApprovalEnded({
      requestId: data.requestId,
      userId: data.userId,
      outcome: "cancelled",
    }),
);

// A new revision is bought from the same suppliers as the one it replaces.
void subscribeToEvent<{ workspaceId?: string; itemId?: string }>(
  "item.revision_created",
  async (data) => {
    if (!data.workspaceId || !data.itemId) return;
    const [item] = await db
      .select({
        id: itemTable.id,
        number: itemTable.number,
        kind: itemTable.kind,
      })
      .from(itemTable)
      .where(
        and(
          eq(itemTable.id, data.itemId),
          eq(itemTable.workspaceId, data.workspaceId),
        ),
      )
      .limit(1);
    if (!item) return;
    const [source] = await db
      .select({ id: itemTable.id })
      .from(itemTable)
      .where(
        and(
          eq(itemTable.workspaceId, data.workspaceId),
          eq(itemTable.number, item.number),
          eq(itemTable.kind, item.kind),
          eq(itemTable.isCurrentRevision, true),
          ne(itemTable.id, item.id),
        ),
      )
      .orderBy(asc(itemTable.createdAt))
      .limit(1);
    if (source) await copySupplierItems(data.workspaceId, source.id, item.id);
  },
);

// Changes that touch no single record tell every reader to refetch.
for (const event of [
  "purchasing.settings_changed",
  "supplier.imported",
] as const) {
  void subscribeToEvent<{ workspaceId?: string }>(event, async (data) => {
    if (!data.workspaceId) return;
    const hint = {
      type: "PURCHASING_CHANGED",
      workspaceId: data.workspaceId,
    };
    const readers = await memberIdsWith(data.workspaceId, {
      supplier: ["read"],
    });
    for (const userId of readers) broadcastToUser(userId, hint);
  });
}

type EventData = Record<string, unknown>;
const str = (value: unknown): string | null =>
  typeof value === "string" && value ? value : null;

for (const action of [
  "supplier.created",
  "supplier.status_changed",
  "supplier.deleted",
  "supplier.imported",
] as const) {
  void subscribeToEvent<EventData>(action, async (data) => {
    const workspaceId = str(data.workspaceId);
    if (!workspaceId) return;
    await trackAudit(() =>
      recordAudit({
        workspaceId,
        action,
        target: {
          type: "supplier",
          id: str(data.supplierId),
          label: str(data.number),
        },
        metadata: {
          from: str(data.from),
          to: str(data.to),
          step: str(data.action),
          created: typeof data.created === "number" ? data.created : null,
          updated: typeof data.updated === "number" ? data.updated : null,
        },
        actor: { userId: str(data.userId) },
      }),
    );
  });
}

// An approved supplier that was renamed lost its approval: worth a line too.
void subscribeToEvent<EventData>("supplier.updated", async (data) => {
  const workspaceId = str(data.workspaceId);
  const changed = Array.isArray(data.changed) ? data.changed : [];
  if (!workspaceId || !changed.includes("approval")) return;
  await trackAudit(() =>
    recordAudit({
      workspaceId,
      action: "supplier.approval_removed",
      target: {
        type: "supplier",
        id: str(data.supplierId),
        label: str(data.number),
      },
      metadata: {},
      actor: { userId: str(data.userId) },
    }),
  );
});

for (const [eventName, action] of [
  ["purchasing.settings_changed", "purchasing.settings_changed"],
  ["workspace.company_profile_changed", "workspace.company_profile_changed"],
] as const) {
  void subscribeToEvent<EventData>(eventName, async (data) => {
    const workspaceId = str(data.workspaceId);
    if (!workspaceId) return;
    await trackAudit(() =>
      recordAudit({
        workspaceId,
        action,
        target: { type: "workspace", id: workspaceId, label: null },
        metadata: {
          changed: Array.isArray(data.changed) ? data.changed : [],
        },
        actor: { userId: str(data.userId) },
      }),
    );
  });
}

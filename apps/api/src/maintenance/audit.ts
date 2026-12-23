import { eq } from "drizzle-orm";
import type { AuditAction } from "../audit-log/actions";
import type { AuditInput } from "../audit-log/record";
import db from "../database";
import { maintenanceOrderTable, taskTable } from "../database/schema";

// Audit entries for maintenance orders (created, updated, status changed,
// deleted), registered with the other event mappers in
// audit-log/capture-events.ts. Entries carry the order's number as their
// label and ids, enums and changed field names as metadata; never titles,
// notes, parts or costs. metadata.projectId is the order's task's project,
// so readers who can't see that project never see the entry.

type EventData = Record<string, unknown>;
type Mapper = (data: EventData) => Promise<AuditInput | null>;

const str = (value: unknown): string | null =>
  typeof value === "string" && value ? value : null;
const names = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];

/** The order's number (while it exists) and its task's current project. */
async function orderInfo(orderId: string, taskId: string | null) {
  const [order] = await db
    .select({ number: maintenanceOrderTable.number })
    .from(maintenanceOrderTable)
    .where(eq(maintenanceOrderTable.id, orderId))
    .limit(1);
  const [task] = taskId
    ? await db
        .select({ projectId: taskTable.projectId })
        .from(taskTable)
        .where(eq(taskTable.id, taskId))
        .limit(1)
    : [];
  return { number: order?.number ?? null, projectId: task?.projectId ?? null };
}

function orderEntry(
  action: AuditAction,
  metadata: (data: EventData) => Record<string, unknown> = () => ({}),
): Mapper {
  return async (data) => {
    const workspaceId = str(data.workspaceId);
    const orderId = str(data.orderId);
    if (!workspaceId || !orderId) return null;
    const taskId = str(data.taskId);
    const info = await orderInfo(orderId, taskId);
    return {
      workspaceId,
      action,
      target: {
        type: "maintenance_order",
        id: orderId,
        label: info.number ?? str(data.number),
      },
      metadata: {
        taskId,
        projectId: info.projectId ?? str(data.projectId),
        ...metadata(data),
      },
      actor: { userId: str(data.userId) },
    };
  };
}

export const MAINTENANCE_AUDIT_EVENTS: Record<string, Mapper> = {
  "maintenance.order_created": orderEntry(
    "maintenance.order_created",
    (data) => ({
      source: str(data.source),
      impact: str(data.impact),
      fromFloor: data.fromFloor === true,
    }),
  ),
  "maintenance.order_updated": orderEntry(
    "maintenance.order_updated",
    (data) => ({ changed: names(data.changed) }),
  ),
  "maintenance.order_status_changed": orderEntry(
    "maintenance.order_status_changed",
    (data) => ({ from: str(data.from), to: str(data.to) }),
  ),
  "maintenance.order_deleted": orderEntry("maintenance.order_deleted"),
};

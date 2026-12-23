import type { AuditAction } from "../audit-log/actions";
import type { AuditInput } from "../audit-log/record";
import {
  WORK_ORDER_EVENTS,
  WORK_ORDER_RECORD_TYPE,
  type WorkOrderEvent,
} from "../production/types";

// Audit entries for work orders, registered with the other event mappers in
// audit-log/capture-events.ts: the number, the statuses and the project, so
// readers who can't see that project never see the entry. What happens at
// the operations is in the order's own history.

type Mapper = (data: Record<string, unknown>) => Promise<AuditInput | null>;

const str = (value: unknown): string | null =>
  typeof value === "string" && value ? value : null;

const entry =
  (action: AuditAction): Mapper =>
  async (raw) => {
    const data = raw as Partial<WorkOrderEvent>;
    if (!data.workspaceId || !data.workOrder) return null;
    return {
      workspaceId: data.workspaceId,
      action,
      target: {
        type: WORK_ORDER_RECORD_TYPE,
        id: data.workOrder.id,
        label: data.workOrder.number,
      },
      metadata: {
        projectId: data.projectId ?? null,
        taskId: data.taskId ?? null,
        from: data.changes?.status?.old ?? null,
        to: data.workOrder.status,
      },
      actor: { userId: data.userId ?? null },
    };
  };

const moved = entry("work_order.status_changed");

export const WORK_ORDER_AUDIT_EVENTS: Record<string, Mapper> = {
  [WORK_ORDER_EVENTS.created]: entry("work_order.created"),
  [WORK_ORDER_EVENTS.deleted]: entry("work_order.deleted"),
  [WORK_ORDER_EVENTS.released]: moved,
  [WORK_ORDER_EVENTS.statusChanged]: moved,
  [WORK_ORDER_EVENTS.completed]: moved,
  [WORK_ORDER_EVENTS.closed]: moved,
  [WORK_ORDER_EVENTS.cancelled]: moved,
  // Work sent out commits the workspace to a supplier.
  [WORK_ORDER_EVENTS.outsideOrdered]: entry("work_order.outside_ordered"),
  "production.settings_updated": async (data) => {
    const workspaceId = str(data.workspaceId);
    if (!workspaceId) return null;
    return {
      workspaceId,
      action: "production.settings_changed",
      target: { type: "workspace", id: workspaceId, label: null },
      metadata: {
        changed: Array.isArray(data.changed) ? data.changed : [],
        projectId: str(data.projectId),
      },
      actor: { userId: str(data.userId) },
    };
  },
};

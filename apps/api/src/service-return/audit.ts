import type { AuditAction } from "../audit-log/actions";
import type { AuditInput } from "../audit-log/record";
import { SERVICE_EVENTS, type ServiceEvent } from "../service/types";

// Audit entries for customer units and returns, registered with the other
// event mappers in audit-log/capture-events.ts: the number, the customer and
// what changed. Never a reason or a note.

type Mapper = (data: Record<string, unknown>) => Promise<AuditInput | null>;

const entry =
  (action: AuditAction): Mapper =>
  async (raw) => {
    const data = raw as Partial<ServiceEvent>;
    if (!data.workspaceId || !data.record) return null;
    const { record, changes } = data;
    const change = changes?.status ?? changes?.customer;
    return {
      workspaceId: data.workspaceId,
      action,
      target: { type: record.type, id: record.id, label: record.number },
      metadata: {
        customer: data.customer?.name ?? null,
        status: record.status,
        from: change?.old ?? null,
        to: change?.new ?? null,
      },
      actor: { userId: data.userId ?? null },
    };
  };

export const SERVICE_RETURN_AUDIT_EVENTS: Record<string, Mapper> = {
  [SERVICE_EVENTS.unitChanged]: entry("service_unit.changed"),
  [SERVICE_EVENTS.returnStatusChanged]: entry("service_return.status_changed"),
};

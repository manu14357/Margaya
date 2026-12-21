import type { AuditAction } from "../audit-log/actions";
import type { AuditInput } from "../audit-log/record";
import {
  SERVICE_CONTRACT_RECORD_TYPE,
  SERVICE_EVENTS,
  SERVICE_JOB_RECORD_TYPE,
  SERVICE_SETTINGS_EVENT,
  type ServiceEvent,
} from "../service/types";

// Audit entries for service jobs, registered with the other event mappers in
// audit-log/capture-events.ts: the number, the statuses and the project, so
// readers who can't see that project never see the entry. Never an amount.

type Mapper = (data: Record<string, unknown>) => Promise<AuditInput | null>;

const entry =
  (action: AuditAction, change?: string): Mapper =>
  async (raw) => {
    const data = raw as Partial<ServiceEvent>;
    if (
      !data.workspaceId ||
      !data.record ||
      data.record.type !== SERVICE_JOB_RECORD_TYPE
    ) {
      return null;
    }
    return {
      workspaceId: data.workspaceId,
      action,
      target: {
        type: SERVICE_JOB_RECORD_TYPE,
        id: data.record.id,
        label: data.record.number,
      },
      metadata: {
        projectId: data.projectId ?? null,
        taskId: data.taskId ?? null,
        ...(change
          ? {
              from: data.changes?.[change]?.old ?? null,
              to: data.changes?.[change]?.new ?? null,
            }
          : {}),
      },
      actor: { userId: data.userId ?? null },
    };
  };

const contractEntry =
  (action: AuditAction): Mapper =>
  async (raw) => {
    const data = raw as Partial<ServiceEvent>;
    if (
      !data.workspaceId ||
      !data.record ||
      data.record.type !== SERVICE_CONTRACT_RECORD_TYPE
    ) {
      return null;
    }
    return {
      workspaceId: data.workspaceId,
      action,
      target: {
        type: SERVICE_CONTRACT_RECORD_TYPE,
        id: data.record.id,
        label: data.record.number,
      },
      metadata: {
        status: data.record.status,
        changed: Object.keys(data.changes ?? {}),
      },
      actor: { userId: data.userId ?? null },
    };
  };

export const SERVICE_JOB_AUDIT_EVENTS: Record<string, Mapper> = {
  [SERVICE_EVENTS.jobCreated]: entry("service_job.created"),
  [SERVICE_EVENTS.jobDeleted]: entry("service_job.deleted"),
  [SERVICE_EVENTS.jobStatusChanged]: entry(
    "service_job.status_changed",
    "status",
  ),
  [SERVICE_EVENTS.estimateAnswered]: entry(
    "service_job.estimate_answered",
    "estimate",
  ),
  [SERVICE_EVENTS.jobSigned]: entry("service_job.signed"),
  // Contracts belong to no project; the fields that changed, by name.
  [SERVICE_EVENTS.contractCreated]: contractEntry("service_contract.created"),
  [SERVICE_EVENTS.contractChanged]: contractEntry("service_contract.changed"),
  [SERVICE_SETTINGS_EVENT]: async (data) => {
    const workspaceId =
      typeof data.workspaceId === "string" ? data.workspaceId : null;
    if (!workspaceId) return null;
    return {
      workspaceId,
      action: "service.settings_changed",
      target: { type: "workspace", id: workspaceId, label: null },
      metadata: { changed: Array.isArray(data.changed) ? data.changed : [] },
      actor: {
        userId: typeof data.userId === "string" ? data.userId : null,
      },
    };
  },
};

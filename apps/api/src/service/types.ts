// The Service app's names, shared by the service, service-unit, service-job
// and service-return folders.

export const SERVICE_APP_KEY = "service" as const;

/** App-record types; jobs and returns are also numbering sequences. */
export const SERVICE_JOB_RECORD_TYPE = "service_job" as const;
export const SERVICE_UNIT_RECORD_TYPE = "service_unit" as const;
export const SERVICE_RETURN_RECORD_TYPE = "service_return" as const;
/** Contracts are a numbering sequence too; plans are not. */
export const SERVICE_CONTRACT_RECORD_TYPE = "service_contract" as const;
export const SERVICE_PLAN_RECORD_TYPE = "service_plan" as const;
export type ServiceRecordType =
  | typeof SERVICE_JOB_RECORD_TYPE
  | typeof SERVICE_UNIT_RECORD_TYPE
  | typeof SERVICE_RETURN_RECORD_TYPE
  | typeof SERVICE_CONTRACT_RECORD_TYPE
  | typeof SERVICE_PLAN_RECORD_TYPE;

export const SERVICE_CHANGED_EVENT = "service.changed" as const;

/** The audit log's copy of a settings save: names of fields, no values. */
export const SERVICE_SETTINGS_EVENT = "service.settings_updated" as const;

/** Published after any change open screens show; ids only, never prices. */
export type ServiceChangedEvent = {
  workspaceId: string;
  recordType: ServiceRecordType;
  recordId: string;
  /** Who can't see this project hears nothing. */
  projectId?: string | null;
};

/** What activity, notifications, webhooks and rules hear about. */
export const SERVICE_EVENTS = {
  jobCreated: "service_job.created",
  jobStatusChanged: "service_job.status_changed",
  jobAssigned: "service_job.assigned",
  // Only jobs nothing happened on.
  jobDeleted: "service_job.deleted",
  estimateAnswered: "service_job.estimate_answered",
  unitCreated: "service_unit.created",
  /** Another customer, or another status. */
  unitChanged: "service_unit.changed",
  /** Goods came in; the status moves as well the first time. */
  returnReceived: "service_return.received",
  returnStatusChanged: "service_return.status_changed",
  contractCreated: "service_contract.created",
  /** Changed, renewed, cancelled or started again. */
  contractChanged: "service_contract.changed",
  /** A plan made a job because it was due. */
  planJobCreated: "service_plan.job_created",
  /** The customer signed a job, on screen or by link. */
  jobSigned: "service_job.signed",
} as const;
export type ServiceEventName =
  (typeof SERVICE_EVENTS)[keyof typeof SERVICE_EVENTS];

/** No prices: these reach webhooks, rules and feeds. */
export type ServiceEvent = {
  workspaceId: string;
  projectId?: string | null;
  taskId?: string | null;
  userId: string | null;
  record: {
    type: ServiceRecordType;
    id: string;
    number: string;
    status: string;
  };
  customer: { id: string; number: string; name: string } | null;
  changes?: Record<string, { old: string | null; new: string | null }>;
};

// The Production app's names, shared by the work-order, production-floor,
// work-order-material, work-order-cost and work-instruction folders.

export const PRODUCTION_APP_KEY = "production" as const;

/**
 * App-record types (history, links, search, scan, files, PDFs). Each is also
 * the key of its numbering sequence.
 */
export const WORK_ORDER_RECORD_TYPE = "work_order" as const;
export const WORK_INSTRUCTION_RECORD_TYPE = "work_instruction" as const;
// Operation batches and the floor's material requests.
export const OPERATION_BATCH_RECORD_TYPE = "operation_batch" as const;
export const MATERIAL_REQUEST_RECORD_TYPE = "material_request" as const;

export type ProductionRecordType =
  | typeof WORK_ORDER_RECORD_TYPE
  | typeof WORK_INSTRUCTION_RECORD_TYPE
  | typeof OPERATION_BATCH_RECORD_TYPE
  | typeof MATERIAL_REQUEST_RECORD_TYPE;

/**
 * Published after any change that open Production screens show; ids only,
 * never costs. The webhook and automation events have names of their own
 * (WORK_ORDER_EVENTS).
 */
export const PRODUCTION_CHANGED_EVENT = "production.changed" as const;
export type ProductionChangedEvent = {
  workspaceId: string;
  recordType: ProductionRecordType;
  recordId: string;
  /** The order's project: who can't see it hears nothing of the order. */
  projectId?: string | null;
  operationId?: string | null;
  workCenterId?: string | null;
};

/** What activity, notifications, webhooks and rules hear about. */
export const WORK_ORDER_EVENTS = {
  created: "work_order.created",
  released: "work_order.released",
  statusChanged: "work_order.status_changed",
  completed: "work_order.completed",
  closed: "work_order.closed",
  cancelled: "work_order.cancelled",
  deleted: "work_order.deleted",
  operationStarted: "work_order.operation_started",
  operationPaused: "work_order.operation_paused",
  operationFinished: "work_order.operation_finished",
  operationReported: "work_order.operation_reported",
  // Outside processing. The pieces and the supplier; never a price.
  outsideOrdered: "work_order.outside_ordered",
  outsideReceived: "work_order.outside_received",
} as const;
export type WorkOrderEventName =
  (typeof WORK_ORDER_EVENTS)[keyof typeof WORK_ORDER_EVENTS];

/** No costs: these reach webhooks, rules and the activity feed. */
export type WorkOrderEvent = {
  workspaceId: string;
  projectId: string;
  taskId: string;
  userId: string | null;
  workOrder: { id: string; number: string; status: string };
  /** The change, when one field changed. */
  changes?: Record<string, { old: string | null; new: string | null }>;
  operation?: { id: string; name: string; workCenterId: string | null };
  report?: {
    kind: "good" | "scrap" | "rework";
    quantity: string;
    reason: string | null;
  };
  /** Outside processing; never a price. */
  outside?: {
    id: string;
    supplier: string;
    quantity: string;
    receivedQuantity: string;
    purchaseOrderNumber: string | null;
  };
};

/**
 * Operation batches and material requests. Ids, numbers and statuses;
 * the webhook catalogue leaves them out (the orders' own events carry the
 * work), the realtime hint and the audit trail take them.
 */
export const OPERATION_BATCH_EVENTS = {
  created: "operation_batch.created",
  started: "operation_batch.started",
  finished: "operation_batch.finished",
  cancelled: "operation_batch.cancelled",
} as const;
export const MATERIAL_REQUEST_EVENTS = {
  created: "material_request.created",
  delivered: "material_request.delivered",
  cancelled: "material_request.cancelled",
} as const;
export type ProductionRecordEvent = {
  workspaceId: string;
  recordId: string;
  number: string;
  status: string;
  userId: string | null;
  /** The orders it touches: who can't see one hears nothing of it. */
  projectIds: string[];
};

// Where a notice about a record opens, below its workspace. A task, project,
// page or board notice opens its own resource (notification-preferences/
// delivery.ts); a module's notice is filed on the workspace and names its
// record in `eventData`. The web app's bell and inbox open the same pages
// (apps/web/src/lib/notification-text.ts), so keep the two in step.

type EventData = Record<string, unknown>;

function text(data: EventData, key: string): string | null {
  const value = data[key];
  return typeof value === "string" && value.length > 0 ? value : null;
}

/** `/<segment>/<id in eventData[key]>`, or the segment's fallback page. */
function record(segment: string, key: string, fallback: string | null = null) {
  return (data: EventData) => {
    const id = text(data, key);
    return id ? `${segment}/${encodeURIComponent(id)}` : fallback;
  };
}

function peoplePage(tab: string, values: Record<string, string | null> = {}) {
  const search = new URLSearchParams({ tab });
  for (const [key, value] of Object.entries(values)) {
    if (value) search.set(key, value);
  }
  return `people?${search}`;
}

const gauge = record("quality/gauges", "registerItemId");
const tool = record("maintenance/tools", "toolId");
const salesQuote = record("sales/quotes", "salesQuoteId");
const serviceJob = record("service/jobs", "serviceJobId");
const purchaseOrder = record("purchasing/orders", "purchaseOrderId");
const workOrder = record("production/orders", "workOrderId", "scheduling");
const training = record("training/learn", "assignmentId");
const supplierQuote = (data: EventData) =>
  record("purchasing/rfqs", "rfqId")(data) ??
  record("purchasing/quotes", "supplierQuoteId")(data);
const ownWeek = (data: EventData) =>
  peoplePage("weeks", { from: text(data, "weekStart") });

/** An automation's record, as its app registered the page. */
const RECORD_PATH = /^[\w-]+(?:\/[\w-]+)+(?:\?[\w=&%-]*)?$/u;

const PAGES: Record<string, (data: EventData) => string | null> = {
  gauge_due: gauge,
  gauge_failed: gauge,
  tool_overdue: tool,
  tool_life_due: tool,
  maintenance_order_created: record("maintenance/orders", "maintenanceOrderId"),
  document_to_read: record("quality/documents", "documentId"),
  risk_review_due: record("quality/risks", "riskId"),
  scar_answered: record("quality/scars", "scarId"),
  supplier_quote_submitted: supplierQuote,
  supplier_quote_declined: supplierQuote,
  supplier_approval_requested: record("purchasing/suppliers", "supplierId"),
  purchase_order_confirmed: purchaseOrder,
  purchase_order_late: purchaseOrder,
  stock_adjustment_not_posted: record("inventory/documents", "stockDocumentId"),
  sales_quote_answered: salesQuote,
  sales_quote_expired: salesQuote,
  sales_order_late: record("sales/orders", "salesOrderId"),
  sales_invoice_overdue: record("sales/invoices", "salesInvoiceId"),
  service_job_assigned: serviceJob,
  service_estimate_answered: serviceJob,
  service_contract_renewal: record("service/contracts", "serviceContractId"),
  operation_assigned: record("production/floor/operations", "operationId"),
  work_orders_late: workOrder,
  work_orders_back_on_time: workOrder,
  work_order_completed: workOrder,
  lots_expiring: record("lots/lot", "lotId", "lots?view=expiring"),
  skills_expiring: () => peoplePage("skills", { view: "expiring" }),
  suggestion_received: () => peoplePage("suggestions"),
  // An answer often closes the idea, and the tab starts on the open ones.
  suggestion_answered: () =>
    peoplePage("suggestions", { view: "mine", status: "any" }),
  time_week_submitted: (data) =>
    peoplePage("weeks", {
      from: text(data, "weekStart"),
      userId: text(data, "personId"),
    }),
  time_week_approved: ownWeek,
  time_week_returned: ownWeek,
  time_week_reminder: ownWeek,
  time_week_waiting: () => peoplePage("weeks", { view: "waiting" }),
  attendance_forgotten: (data) =>
    data.own === true
      ? "people/clock"
      : peoplePage("attendance", {
          view: "days",
          from: text(data, "clockIn")?.slice(0, 10) ?? null,
          userId: text(data, "personId"),
        }),
  training_assigned: training,
  training_due_soon: training,
  training_overdue: training,
  automation_notice: (data) => {
    const path = text(data, "recordPath");
    return path && RECORD_PATH.test(path) ? path : null;
  },
  cycle_rollover: (data) => {
    const projectId = text(data, "projectId");
    // The cycle the open work moved to; the closed one when nothing moved.
    const cycleId = text(data, "targetCycleId") ?? text(data, "cycleId");
    if (!projectId) return null;
    const cycles = `project/${encodeURIComponent(projectId)}/cycles`;
    return cycleId ? `${cycles}/${encodeURIComponent(cycleId)}` : cycles;
  },
};

/** The app path a module's notice opens, or null when it has no record. */
export function noticePath(notification: {
  type: string;
  eventData: unknown;
  workspaceId: string;
}): string | null {
  const { type, eventData, workspaceId } = notification;
  if (!Object.hasOwn(PAGES, type)) return null;
  const data =
    eventData && typeof eventData === "object" && !Array.isArray(eventData)
      ? (eventData as EventData)
      : {};
  const page = PAGES[type]?.(data);
  return page ? `/dashboard/workspace/${workspaceId}/${page}` : null;
}

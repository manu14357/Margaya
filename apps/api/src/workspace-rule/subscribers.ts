import { subscribeToEvent } from "../events";
import { hintRecordReaders } from "../ws/record-hints";
import { enqueueWorkspaceTrigger } from "./engine";
import { orderImpact, type TriggerHit } from "./triggers";

// Workspace rule triggers, read from the module events their controllers
// publish after the commit. Each subscriber only queues; the engine runs on
// a later tick, outside the publisher. Event names and payloads are the
// modules' own (ids, enums and flags only).

type Data = Record<string, unknown>;

function str(value: unknown): string | null {
  return typeof value === "string" && value ? value : null;
}

function hit(
  data: Data,
  base: Pick<TriggerHit, "type" | "recordType">,
  recordKey: string,
  extra: Partial<TriggerHit> = {},
): TriggerHit | null {
  const workspaceId = str(data.workspaceId);
  const recordId = str(data[recordKey]);
  if (!workspaceId || !recordId) return null;
  return {
    ...base,
    workspaceId,
    recordId,
    projectId: str(data.projectId),
    taskId: str(data.taskId),
    ...extra,
  };
}

function queue(value: TriggerHit | null) {
  if (value) enqueueWorkspaceTrigger(value);
}

subscribeToEvent<Data>("quality.issue_created", async (data) => {
  queue(
    hit(
      data,
      { type: "quality_issue_created", recordType: "quality_issue" },
      "issueId",
    ),
  );
});

subscribeToEvent<Data>("quality.issue_closed", async (data) => {
  queue(
    hit(
      data,
      { type: "quality_issue_closed", recordType: "quality_issue" },
      "issueId",
    ),
  );
});

subscribeToEvent<Data>("inspection.failed", async (data) => {
  queue(
    hit(
      data,
      { type: "inspection_failed", recordType: "inspection_run" },
      "runId",
      {
        criticalFailed: data.criticalFailed === true,
        checklistName: str(data.checklistName),
      },
    ),
  );
});

subscribeToEvent<Data>("maintenance.order_created", async (data) => {
  queue(
    hit(
      data,
      { type: "maintenance_order_created", recordType: "maintenance_order" },
      "orderId",
    ),
  );
  if (data.fromFloor === true) {
    queue(
      hit(
        data,
        {
          type: "maintenance_request_created",
          recordType: "maintenance_order",
        },
        "orderId",
      ),
    );
  }
  if (data.impact !== "down") return;
  queue(
    hit(
      data,
      { type: "maintenance_order_down", recordType: "maintenance_order" },
      "orderId",
    ),
  );
});

subscribeToEvent<Data>("maintenance.order_updated", async (data) => {
  // The payload names changed fields only; the order says if it is down now.
  const changed = Array.isArray(data.changed) ? data.changed : [];
  if (!changed.includes("impact")) return;
  const workspaceId = str(data.workspaceId);
  const orderId = str(data.orderId);
  if (!workspaceId || !orderId) return;
  if ((await orderImpact(workspaceId, orderId)) !== "down") return;
  queue(
    hit(
      data,
      { type: "maintenance_order_down", recordType: "maintenance_order" },
      "orderId",
    ),
  );
});

subscribeToEvent<Data>("maintenance.order_completed", async (data) => {
  queue(
    hit(
      data,
      { type: "maintenance_order_completed", recordType: "maintenance_order" },
      "orderId",
    ),
  );
});

subscribeToEvent<Data>("item_method.activated", async (data) => {
  queue(
    hit(data, { type: "item_method_activated", recordType: "item" }, "itemId"),
  );
});

subscribeToEvent<Data>("change_request.released", async (data) => {
  queue(
    hit(
      data,
      { type: "change_request_released", recordType: "change_request" },
      "changeRequestId",
    ),
  );
});

subscribeToEvent<Data>("lot.expiring", async (data) => {
  queue(
    hit(data, { type: "lot_expiring", recordType: "inventory_lot" }, "lotId"),
  );
});

subscribeToEvent<Data>("lot.status_changed", async (data) => {
  const type =
    data.status === "on_hold"
      ? "lot_held"
      : data.status === "rejected"
        ? "lot_rejected"
        : null;
  if (!type) return;
  queue(hit(data, { type, recordType: "inventory_lot" }, "lotId"));
});

subscribeToEvent<Data>("lot.recall_opened", async (data) => {
  queue(
    hit(
      data,
      { type: "lot_recall_opened", recordType: "lot_recall" },
      "recallId",
    ),
  );
});

// Work orders name their record in `workOrder`, not at the top level.
for (const [event, type] of [
  ["work_order.released", "work_order_released"],
  ["work_order.completed", "work_order_completed"],
  ["work_order.cancelled", "work_order_cancelled"],
  ["work_order.late", "work_order_late"],
  ["work_order.back_on_time", "work_order_back_on_time"],
] as const) {
  subscribeToEvent<Data>(event, async (data) => {
    const order = data.workOrder as Data | undefined;
    queue(
      hit(
        { ...data, workOrderId: order?.id },
        { type, recordType: "work_order" },
        "workOrderId",
      ),
    );
  });
}

// Sales records are named in `record`.
for (const event of [
  "sales_quote.sent",
  "sales_quote.answered",
  "sales_quote.expired",
] as const) {
  subscribeToEvent<Data>(event, async (data) => {
    const record = data.record as Data | undefined;
    const type =
      event === "sales_quote.sent"
        ? "sales_quote_sent"
        : event === "sales_quote.expired"
          ? "sales_quote_expired"
          : record?.status === "lost"
            ? "sales_quote_lost"
            : "sales_quote_accepted";
    queue(
      hit(
        { ...data, salesQuoteId: record?.id },
        { type, recordType: "sales_quote" },
        "salesQuoteId",
      ),
    );
  });
}

for (const event of [
  "sales_order.confirmed",
  "sales_order.status_changed",
  "sales_order.late",
] as const) {
  subscribeToEvent<Data>(event, async (data) => {
    const record = data.record as Data | undefined;
    const changes = data.changes as Record<string, Data> | undefined;
    const type =
      event === "sales_order.confirmed"
        ? "sales_order_confirmed"
        : event === "sales_order.late"
          ? "sales_order_late"
          : record?.status === "cancelled"
            ? "sales_order_cancelled"
            : // Opening a closed order again ships nothing.
              record?.status === "shipped" && changes?.status?.old !== "closed"
              ? "sales_order_shipped"
              : null;
    if (!type) return;
    queue(
      hit(
        { ...data, salesOrderId: record?.id },
        { type, recordType: "sales_order" },
        "salesOrderId",
      ),
    );
  });
}

// Service jobs: made, completed, and what the customer said to the estimate.
for (const event of [
  "service_job.created",
  "service_job.status_changed",
  "service_job.estimate_answered",
] as const) {
  subscribeToEvent<Data>(event, async (data) => {
    const record = data.record as Data | undefined;
    const changes = data.changes as Record<string, Data> | undefined;
    const type =
      event === "service_job.created"
        ? "service_job_created"
        : event === "service_job.estimate_answered"
          ? changes?.estimate?.new === "approved"
            ? "service_estimate_approved"
            : "service_estimate_declined"
          : record?.status === "completed"
            ? "service_job_completed"
            : null;
    if (!type) return;
    queue(
      hit(
        { ...data, serviceJobId: record?.id },
        { type, recordType: "service_job" },
        "serviceJobId",
      ),
    );
  });
}

// Customer returns: the status says what happened; goods that come in have
// their own event, once per receipt.
subscribeToEvent<Data>("service_return.status_changed", async (data) => {
  const record = data.record as Data | undefined;
  const changes = data.changes as Record<string, Data> | undefined;
  const type =
    record?.status === "authorized" && changes?.status?.old === "draft"
      ? "service_return_authorized"
      : record?.status === "closed"
        ? "service_return_closed"
        : null;
  if (!type) return;
  queue(
    hit(
      { ...data, returnId: record?.id },
      { type, recordType: "service_return" },
      "returnId",
    ),
  );
});

subscribeToEvent<Data>("service_return.received", async (data) => {
  const record = data.record as Data | undefined;
  queue(
    hit(
      { ...data, returnId: record?.id },
      { type: "service_return_received", recordType: "service_return" },
      "returnId",
    ),
  );
});

// The person's skill: who reads it is the rule of its certificate.
subscribeToEvent<Data>("member_skill.expiring", async (data) => {
  queue(
    hit(
      data,
      { type: "skill_expiring", recordType: "member_skill" },
      "memberSkillId",
    ),
  );
});

// A week of time, named by its person and Monday, never by its hours.
for (const [event, type] of [
  ["time_week.submitted", "time_week_submitted"],
  ["time_week.approved", "time_week_approved"],
  ["time_week.returned", "time_week_returned"],
] as const) {
  subscribeToEvent<Data>(event, async (data) => {
    queue(hit(data, { type, recordType: "time_week" }, "weekId"));
  });
}

// Purchase orders: released and fully received come as status changes,
// confirmed has its own event. Ids, the number and statuses only.
subscribeToEvent<Data>("purchase_order.status_changed", async (data) => {
  const type =
    data.to === "released"
      ? "purchase_order_released"
      : data.to === "received"
        ? "purchase_order_received"
        : null;
  if (!type) return;
  queue(hit(data, { type, recordType: "purchase_order" }, "purchaseOrderId"));
});

subscribeToEvent<Data>("purchase_order.confirmed", async (data) => {
  queue(
    hit(
      data,
      { type: "purchase_order_confirmed", recordType: "purchase_order" },
      "purchaseOrderId",
    ),
  );
});

subscribeToEvent<Data>("inventory.document_posted", async (data) => {
  queue(
    hit(
      data,
      { type: "stock_document_posted", recordType: "inventory_document" },
      "documentId",
    ),
  );
});

// Once per drop below the minimum; the record is the item, never a quantity.
subscribeToEvent<Data>("inventory.below_minimum", async (data) => {
  queue(
    hit(data, { type: "stock_below_minimum", recordType: "item" }, "itemId", {
      // The reorder task belongs to the stock check, not to the item.
      taskId: null,
    }),
  );
});

subscribeToEvent<Data>("quality.inspection_lot_decided", async (data) => {
  const type =
    data.result === "accepted"
      ? "inspection_lot_accepted"
      : data.result === "rejected"
        ? "inspection_lot_rejected"
        : null;
  if (!type) return;
  queue(hit(data, { type, recordType: "inspection_lot" }, "lotId"));
});

subscribeToEvent<Data>("sales_invoice.overdue", async (data) => {
  queue(
    hit(
      data,
      { type: "sales_invoice_overdue", recordType: "sales_invoice" },
      "salesInvoiceId",
    ),
  );
});

for (const [event, type] of [
  ["supplier_bill.created", "supplier_bill_created"],
  ["supplier_bill.approved", "supplier_bill_approved"],
] as const) {
  subscribeToEvent<Data>(event, async (data) => {
    // A credit is not a bill to look at or pay.
    if (data.kind === "credit") return;
    queue(hit(data, { type, recordType: "supplier_bill" }, "billId"));
  });
}

// The Automation screens stay live. Rule changes, runs and a rule
// turning itself off tell the people who may manage rules; the hint names
// the rule only, never a record or a step's result.
for (const type of [
  "workspace_automation.rule_changed",
  "workspace_automation.run_logged",
  "workspace_automation.rule_turned_off",
]) {
  subscribeToEvent<Data>(type, async (data) => {
    const workspaceId = str(data.workspaceId);
    if (!workspaceId) return;
    await hintRecordReaders(
      {
        workspaceId,
        type: "AUTOMATION_CHANGED",
        recordType: "workspace_automation_rule",
        recordId: str(data.ruleId),
      },
      { workspace: ["manage_settings"] },
    );
  });
}

import { subscribeToEvent } from "../events";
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

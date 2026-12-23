import { eq } from "drizzle-orm";
import db from "../database";
import { taskTable } from "../database/schema";
import { subscribeToEvent } from "../events";
import { hintRecordReaders, type Need } from "../ws/record-hints";
import { syncOrdersForTasks } from "./orders";

// An order's status is its task's: these keep the cached status (and with it
// the completed/status events and the down state) in step whenever a task
// moves column, gets or loses its assignee, or goes to or comes back from
// the trash. Tasks that are not orders cost one indexed lookup.

type TaskEvent = { taskId?: string; userId?: string | null };
type TasksEvent = { taskIds?: string[]; userId?: string | null };

const singleTaskEvents = [
  "task.status_changed",
  "task.moved",
  "task.reopened",
  "task.deleted",
  "task.restored",
  "task.assignee_changed",
  "task.unassigned",
];

for (const event of singleTaskEvents) {
  subscribeToEvent<TaskEvent>(event, async (data) => {
    if (!data?.taskId) return;
    await syncOrdersForTasks([data.taskId], data.userId ?? null);
  });
}

subscribeToEvent<TasksEvent>("task.automation_applied", async (data) => {
  if (!data?.taskIds?.length) return;
  await syncOrdersForTasks(data.taskIds, data.userId ?? null);
});

// The Maintenance app's realtime hint: MAINTENANCE_CHANGED with the record's
// type and id only. Orders are tasks, so only members who may read orders
// and see the task's project hear of one. Work centers also show on the
// floor, the plan and the work order pages, so their readers hear too.
// Bursts (an import, the plan generator) are coalesced in ws/record-hints.ts.

const ORDER_READERS: Need = { maintenance: ["read"] };
const WORK_CENTER_READERS: Need[] = [
  { work_center: ["read"] },
  { work_order: ["read"] },
  { schedule: ["read"] },
];

type MaintenanceEvent = {
  workspaceId?: string;
  orderId?: string;
  taskId?: string;
  projectId?: string | null;
  workCenterId?: string;
  planId?: string;
  processId?: string;
};

async function orderProject(data: MaintenanceEvent) {
  if (data.projectId) return data.projectId;
  if (!data.taskId) return null;
  const [task] = await db
    .select({ projectId: taskTable.projectId })
    .from(taskTable)
    .where(eq(taskTable.id, data.taskId))
    .limit(1);
  return task?.projectId ?? null;
}

for (const name of [
  "maintenance.order_created",
  "maintenance.order_updated",
  "maintenance.order_deleted",
  "maintenance.order_status_changed",
  "maintenance.order_completed",
]) {
  subscribeToEvent<MaintenanceEvent>(name, async (data) => {
    if (!data?.workspaceId || !data.orderId) return;
    const projectId = await orderProject(data);
    // An order whose task is gone (deleted with it) has no project to
    // check against: say nothing rather than tell everyone.
    if (!projectId) return;
    await hintRecordReaders(
      {
        workspaceId: data.workspaceId,
        type: "MAINTENANCE_CHANGED",
        recordType: "maintenance_order",
        recordId: data.orderId,
        projectId,
      },
      ORDER_READERS,
    );
  });
}

for (const name of [
  "maintenance.work_center_created",
  "maintenance.work_center_updated",
  "maintenance.work_center_deleted",
  "maintenance.work_center_down",
  "maintenance.work_center_up",
  "maintenance.work_centers_imported",
]) {
  subscribeToEvent<MaintenanceEvent>(name, async (data) => {
    if (!data?.workspaceId) return;
    await hintRecordReaders(
      {
        workspaceId: data.workspaceId,
        type: "MAINTENANCE_CHANGED",
        recordType: "work_center",
        recordId: data.workCenterId ?? null,
      },
      WORK_CENTER_READERS,
    );
  });
}

for (const [name, recordType, idField] of [
  ["maintenance.plan_changed", "maintenance_plan", "planId"],
  ["maintenance.process_changed", "maintenance_process", "processId"],
  ["maintenance.failure_modes_changed", null, null],
  ["maintenance.settings_updated", null, null],
] as const) {
  subscribeToEvent<MaintenanceEvent>(name, async (data) => {
    if (!data?.workspaceId) return;
    await hintRecordReaders(
      {
        workspaceId: data.workspaceId,
        type: "MAINTENANCE_CHANGED",
        recordType,
        recordId: idField ? (data[idField] ?? null) : null,
      },
      ORDER_READERS,
    );
  });
}

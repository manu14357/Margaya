import { eq } from "drizzle-orm";
import db from "../database";
import {
  gaugeTable,
  maintenanceOrderTable,
  registerItemTable,
  taskTable,
} from "../database/schema";
import { subscribeToEvent } from "../events";
import { notifySystem } from "../notification/system";
import { memberIdsWith } from "../utils/member-ids-with";
import { broadcastToWorkspace } from "../ws/workspace-hints";
import { notifyGroupRecipients, topicHasGroups } from "./service";

// Tells the groups chosen in a module's settings about its events. Each
// notice is one row per person; createNotification still checks that they
// can see the record's project (restricted projects) and their switches.
// Titles go only into the person's own inbox, never onto the event bus.

export const MAINTENANCE_ORDER_NOTICE = "maintenance_order_created";
export const WORK_ORDER_COMPLETED_NOTICE = "work_order_completed";
const GAUGE_DUE_NOTICE = "gauge_due";

type Data = Record<string, unknown>;
const str = (value: unknown) =>
  typeof value === "string" && value ? value : null;

async function tell(
  userIds: readonly string[],
  notice: Omit<Parameters<typeof notifySystem>[0], "userId">,
) {
  for (const userId of userIds) {
    try {
      await notifySystem({ ...notice, userId });
    } catch (error) {
      console.error("notify-group: failed to notify a group member", error);
    }
  }
}

void subscribeToEvent<Data>("quality.gauge_due", async (data) => {
  const workspaceId = str(data.workspaceId);
  const registerItemId = str(data.registerItemId);
  // A failed calibration was announced when it was recorded.
  if (!workspaceId || !registerItemId || data.failed === true) return;
  const [gauge] = await db
    .select({
      number: gaugeTable.number,
      name: registerItemTable.name,
      status: registerItemTable.status,
      ownerId: gaugeTable.ownerId,
      createdBy: gaugeTable.createdBy,
    })
    .from(gaugeTable)
    .innerJoin(
      registerItemTable,
      eq(registerItemTable.id, gaugeTable.registerItemId),
    )
    .where(eq(gaugeTable.registerItemId, registerItemId))
    .limit(1);
  if (!gauge || gauge.status === "retired") return;
  // The gauge's owner (or its maker) already hears of it from Quality.
  const userIds = await notifyGroupRecipients(workspaceId, "calibration_due", [
    gauge.ownerId,
    gauge.createdBy,
  ]);
  await tell(userIds, {
    type: GAUGE_DUE_NOTICE,
    title: `Calibration due: ${gauge.number} ${gauge.name}`,
    content: "Record its calibration to keep using it.",
    eventData: {
      workspaceId,
      registerItemId,
      gaugeNumber: gauge.number,
      gaugeName: gauge.name,
    },
    resourceId: workspaceId,
    resourceType: "workspace",
  });
});

void subscribeToEvent<Data>("maintenance.order_created", async (data) => {
  const workspaceId = str(data.workspaceId);
  const orderId = str(data.orderId);
  if (!workspaceId || !orderId) return;
  const actorId = str(data.userId);
  const [order] = await db
    .select({
      number: maintenanceOrderTable.number,
      fromFloor: maintenanceOrderTable.fromFloor,
      taskId: maintenanceOrderTable.taskId,
      title: taskTable.title,
    })
    .from(maintenanceOrderTable)
    .innerJoin(taskTable, eq(taskTable.id, maintenanceOrderTable.taskId))
    .where(eq(maintenanceOrderTable.id, orderId))
    .limit(1);
  if (!order) return;
  let userIds = await notifyGroupRecipients(workspaceId, "maintenance_order", [
    actorId,
  ]);
  // The floor is told that maintenance has its report. While nobody chose
  // who that is, it is the people who manage maintenance.
  if (
    order.fromFloor &&
    !(await topicHasGroups(workspaceId, "maintenance_order"))
  ) {
    userIds = (
      await memberIdsWith(workspaceId, { maintenance: ["delete"] })
    ).filter((id) => id !== actorId);
  }
  if (userIds.length === 0) return;
  await tell(userIds, {
    type: MAINTENANCE_ORDER_NOTICE,
    title: `New maintenance order: ${order.number} ${order.title}`,
    content: order.title,
    eventData: {
      workspaceId,
      maintenanceOrderId: orderId,
      orderNumber: order.number,
      orderTitle: order.title,
      impact: str(data.impact),
    },
    // The order's task: people who can't see its project hear nothing.
    resourceId: order.taskId,
    resourceType: "task",
    actorId,
  });
});

void subscribeToEvent<Data>("work_order.completed", async (data) => {
  const workspaceId = str(data.workspaceId);
  const taskId = str(data.taskId);
  const workOrder = data.workOrder as Data | undefined;
  const workOrderId = str(workOrder?.id);
  const number = str(workOrder?.number);
  if (!workspaceId || !taskId || !workOrderId || !number) return;
  const actorId = str(data.userId);
  const userIds = await notifyGroupRecipients(
    workspaceId,
    "work_order_completed",
    [actorId],
  );
  if (userIds.length === 0) return;
  const [task] = await db
    .select({ title: taskTable.title })
    .from(taskTable)
    .where(eq(taskTable.id, taskId))
    .limit(1);
  const title = task?.title ?? number;
  await tell(userIds, {
    type: WORK_ORDER_COMPLETED_NOTICE,
    title: `Work order finished: ${number}`,
    content: title,
    eventData: {
      workspaceId,
      workOrderId,
      workOrderNumber: number,
      workOrderTitle: title,
    },
    resourceId: taskId,
    resourceType: "task",
    actorId,
  });
});

// The settings pages of every member refetch; ids only.
void subscribeToEvent<Data>("notify_group.updated", async (data) => {
  const workspaceId = str(data.workspaceId);
  if (!workspaceId) return;
  await broadcastToWorkspace(workspaceId, {
    type: "NOTIFY_GROUPS_UPDATED",
    workspaceId,
  });
});

import { subscribeToEvent } from "../events";
import { WORK_ORDER_EVENTS, type WorkOrderEvent } from "../production/types";
import { insertTaskActivity } from "../task-activity/insert-activity";

// The task's activity says what happened to its work order. Its people are
// told by the card's own move, so nobody hears the same thing twice.

const ON_TASK = [
  WORK_ORDER_EVENTS.created,
  WORK_ORDER_EVENTS.released,
  WORK_ORDER_EVENTS.statusChanged,
  WORK_ORDER_EVENTS.completed,
  WORK_ORDER_EVENTS.closed,
  WORK_ORDER_EVENTS.cancelled,
  WORK_ORDER_EVENTS.deleted,
];

for (const name of ON_TASK) {
  void subscribeToEvent<WorkOrderEvent>(name, (data) =>
    insertTaskActivity({
      taskId: data.taskId,
      type:
        name === WORK_ORDER_EVENTS.created
          ? "work_order_created"
          : name === WORK_ORDER_EVENTS.deleted
            ? "work_order_deleted"
            : "work_order_status_changed",
      userId: data.userId,
      eventData: {
        workOrderId: data.workOrder.id,
        number: data.workOrder.number,
        status: data.workOrder.status,
      },
    }),
  );
}

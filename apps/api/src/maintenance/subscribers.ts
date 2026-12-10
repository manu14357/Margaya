import { subscribeToEvent } from "../events";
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

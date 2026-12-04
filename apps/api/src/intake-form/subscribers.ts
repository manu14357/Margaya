import { subscribeToEvent } from "../events";
import {
  INTAKE_ITEM_UPDATED,
  type IntakeItemUpdatedEvent,
} from "../intake/events";
import { notifyReporter, notifyReportersOfTasks } from "./reporter";

// Reporter status emails (request forms). Triage decisions arrive as intake
// events; "done" and "closed" come from the task's own status changes, which
// every status write publishes, and from the scheduled auto-close.

subscribeToEvent<IntakeItemUpdatedEvent>(INTAKE_ITEM_UPDATED, async (event) => {
  await notifyReporter(event.intakeItemId);
});

subscribeToEvent<{ taskId?: string }>("task.status_changed", async (data) => {
  if (data.taskId) await notifyReportersOfTasks([data.taskId]);
});

subscribeToEvent<{ taskIds?: string[] }>(
  "task.automation_applied",
  async (data) => {
    if (data.taskIds?.length) await notifyReportersOfTasks(data.taskIds);
  },
);

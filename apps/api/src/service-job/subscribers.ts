import { eq } from "drizzle-orm";
import db from "../database";
import { serviceJobTable, taskTable } from "../database/schema";
import { subscribeToEvent } from "../events";
import { publishServiceChange } from "../service/platform";
import {
  SERVICE_EVENTS,
  SERVICE_JOB_RECORD_TYPE,
  type ServiceEvent,
} from "../service/types";
import { insertTaskActivity } from "../task-activity/insert-activity";
import { emailCustomer } from "./customer-email";
import { notifyEstimateAnswered } from "./notify";

// The task's activity says what happened to its job. Its people are told by
// the card's own move, so nobody hears the same thing twice.

const ACTIVITY = {
  [SERVICE_EVENTS.jobCreated]: "service_job_created",
  [SERVICE_EVENTS.jobStatusChanged]: "service_job_status_changed",
  [SERVICE_EVENTS.estimateAnswered]: "service_job_estimate_answered",
  [SERVICE_EVENTS.jobDeleted]: "service_job_deleted",
} as const;

for (const [name, type] of Object.entries(ACTIVITY)) {
  void subscribeToEvent<ServiceEvent>(name, async (data) => {
    if (!data.taskId) return;
    await insertTaskActivity({
      taskId: data.taskId,
      type,
      userId: data.userId,
      eventData: {
        serviceJobId: data.record.id,
        number: data.record.number,
        status: data.record.status,
        ...(type === "service_job_estimate_answered"
          ? { answer: data.changes?.estimate?.new ?? null }
          : {}),
      },
    });
  });
}

void subscribeToEvent<ServiceEvent>(SERVICE_EVENTS.jobStatusChanged, (data) =>
  emailCustomer(data),
);

void subscribeToEvent<ServiceEvent>(SERVICE_EVENTS.estimateAnswered, (data) =>
  notifyEstimateAnswered(data),
);

// A job shows its task's title, people, priority and due date, so open job
// screens hear about those too.
const ON_TASK = [
  "task.title_changed",
  "task.assignee_changed",
  "task.unassigned",
  "task.due_date_changed",
  "task.priority_changed",
  "task.updated",
] as const;

for (const name of ON_TASK) {
  void subscribeToEvent<{ taskId?: string }>(name, async ({ taskId }) => {
    if (!taskId) return;
    const [job] = await db
      .select({
        id: serviceJobTable.id,
        workspaceId: serviceJobTable.workspaceId,
        projectId: taskTable.projectId,
      })
      .from(serviceJobTable)
      .innerJoin(taskTable, eq(taskTable.id, serviceJobTable.taskId))
      .where(eq(serviceJobTable.taskId, taskId))
      .limit(1);
    if (!job) return;
    await publishServiceChange({
      workspaceId: job.workspaceId,
      recordType: SERVICE_JOB_RECORD_TYPE,
      recordId: job.id,
      projectId: job.projectId,
    });
  });
}

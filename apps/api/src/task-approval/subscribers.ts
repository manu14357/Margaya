import { subscribeToEvent } from "../events";
import { notifyTaskEvent } from "../notification/recipients";
import { insertTaskActivity } from "../task-activity/insert-activity";

// Approval records: the task's activity history and the approvers' and
// requester's notifications. Realtime hints are mapped in ws/index.ts.

subscribeToEvent<{
  taskId: string;
  requestId: string;
  userId: string;
  notifyIds: string[];
  approverIds: string[];
  requiredCount: number;
  ordered: boolean;
  reason: string;
}>("task.approval_requested", async (data) => {
  await insertTaskActivity({
    taskId: data.taskId,
    type: "approval_requested",
    userId: data.userId,
    eventData: {
      requestId: data.requestId,
      reason: data.reason,
      approverCount: data.approverIds.length,
      requiredCount: data.requiredCount,
      ordered: data.ordered,
    },
  });
  await notifyTaskEvent({
    taskId: data.taskId,
    kind: "approvalRequested",
    actorId: data.userId,
    directIds: data.notifyIds,
    eventData: { requestId: data.requestId, reason: data.reason },
    title: "Approval requested",
    content: data.reason,
  });
});

subscribeToEvent<{
  taskId: string;
  requestId: string;
  userId: string;
  decision: string;
  comment: string | null;
  notifyIds: string[];
}>("task.approval_decided", async (data) => {
  await insertTaskActivity({
    taskId: data.taskId,
    type: "approval_decided",
    userId: data.userId,
    eventData: {
      requestId: data.requestId,
      decision: data.decision,
      ...(data.comment ? { comment: data.comment } : {}),
    },
  });
  // An ordered request asks the next approver now.
  if (data.notifyIds.length > 0) {
    await notifyTaskEvent({
      taskId: data.taskId,
      kind: "approvalRequested",
      actorId: data.userId,
      directIds: data.notifyIds,
      eventData: { requestId: data.requestId },
      title: "Approval requested",
    });
  }
});

subscribeToEvent<{
  taskId: string;
  requestId: string;
  userId: string;
  outcome: string;
  requestedBy: string | null;
}>("task.approval_resolved", async (data) => {
  await insertTaskActivity({
    taskId: data.taskId,
    type: "approval_resolved",
    userId: null,
    eventData: { requestId: data.requestId, outcome: data.outcome },
  });
  if (data.requestedBy) {
    await notifyTaskEvent({
      taskId: data.taskId,
      kind: "approvalResolved",
      actorId: data.userId,
      directIds: [data.requestedBy],
      eventData: { requestId: data.requestId, outcome: data.outcome },
      title:
        data.outcome === "approved"
          ? "Approval granted"
          : data.outcome === "rejected"
            ? "Approval rejected"
            : "Changes requested",
    });
  }
});

subscribeToEvent<{ taskId: string; requestId: string; userId: string }>(
  "task.approval_cancelled",
  async (data) => {
    await insertTaskActivity({
      taskId: data.taskId,
      type: "approval_cancelled",
      userId: data.userId,
      eventData: { requestId: data.requestId },
    });
  },
);

subscribeToEvent<{
  taskId: string;
  userId: string;
  reason: string;
  fromColumnName: string | null;
  toColumnName: string;
}>("task.reopened", async (data) => {
  await insertTaskActivity({
    taskId: data.taskId,
    type: "reopened",
    userId: data.userId,
    eventData: {
      reason: data.reason,
      fromColumnName: data.fromColumnName,
      toColumnName: data.toColumnName,
    },
  });
});

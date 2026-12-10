import { subscribeToEvent } from "../events";
import { enqueueTrigger } from "./engine";

// Trigger events, read from the internal events the existing controllers
// publish after their commit. Each subscriber only queues; the engine runs
// on a later tick, outside the publisher.

type Base = { taskId?: string | null; projectId?: string | null };

function str(value: unknown): string | null {
  return typeof value === "string" && value ? value : null;
}

function ids(data: Base): { taskId: string; projectId: string } | null {
  const taskId = str(data.taskId);
  const projectId = str(data.projectId);
  return taskId && projectId ? { taskId, projectId } : null;
}

subscribeToEvent<Base & { source?: string }>("task.created", async (data) => {
  const at = ids(data);
  if (at) {
    enqueueTrigger({
      ...at,
      type: "task_created",
      fromIntake: data.source === "intake",
    });
  }
});

subscribeToEvent<Base & { oldStatus?: string | null; newStatus?: string }>(
  "task.status_changed",
  async (data) => {
    const at = ids(data);
    const to = str(data.newStatus);
    if (!at || !to || data.oldStatus === to) return;
    enqueueTrigger({
      ...at,
      type: "status_changed",
      from: str(data.oldStatus),
      to,
    });
  },
);

subscribeToEvent<Base & { newAssigneeId?: string }>(
  "task.assignee_changed",
  async (data) => {
    const at = ids(data);
    const userId = str(data.newAssigneeId);
    if (at && userId) enqueueTrigger({ ...at, type: "assignee_added", userId });
  },
);

subscribeToEvent<Base & { oldAssigneeId?: string }>(
  "task.unassigned",
  async (data) => {
    const at = ids(data);
    const userId = str(data.oldAssigneeId);
    if (at && userId) {
      enqueueTrigger({ ...at, type: "assignee_removed", userId });
    }
  },
);

for (const [eventName, type] of [
  ["task.label_assigned", "label_added"],
  ["task.label_created", "label_added"],
  ["task.label_unassigned", "label_removed"],
] as const) {
  subscribeToEvent<Base & { label?: { name?: unknown } }>(
    eventName,
    async (data) => {
      const at = ids(data);
      const label = str(data.label?.name);
      if (at && label) enqueueTrigger({ ...at, type, label });
    },
  );
}

subscribeToEvent<Base & { oldPriority?: string; newPriority?: string }>(
  "task.priority_changed",
  async (data) => {
    const at = ids(data);
    const to = str(data.newPriority);
    if (!at || !to || data.oldPriority === to) return;
    enqueueTrigger({ ...at, type: "priority_changed", to });
  },
);

subscribeToEvent<Base & { newDueDate?: unknown }>(
  "task.due_date_changed",
  async (data) => {
    const at = ids(data);
    if (at && data.newDueDate) enqueueTrigger({ ...at, type: "due_date_set" });
  },
);

subscribeToEvent<Base>("comment.created", async (data) => {
  const at = ids(data);
  if (at) enqueueTrigger({ ...at, type: "comment_added" });
});

subscribeToEvent<Base & { newCycleId?: string | null }>(
  "task.cycle_changed",
  async (data) => {
    const at = ids(data);
    const cycleId = str(data.newCycleId);
    if (at && cycleId)
      enqueueTrigger({ ...at, type: "moved_to_cycle", cycleId });
  },
);

function fieldChanged(
  at: { taskId: string; projectId: string },
  fieldId: string | null,
  oldValue: unknown,
  newValue: unknown,
) {
  if (!fieldId || typeof newValue !== "string") return;
  const from = typeof oldValue === "string" ? oldValue : null;
  if ((from ?? "") === newValue) return;
  enqueueTrigger({
    ...at,
    type: "custom_field_changed",
    fieldId,
    from,
    to: newValue === "" ? null : newValue,
  });
}

// One task's field set by a person (the values a new task starts with fire
// nothing). Setting the same value again is no change.
subscribeToEvent<
  Base & { fieldId?: string; oldValue?: string | null; newValue?: string }
>("task.custom_field_changed", async (data) => {
  const at = ids(data);
  if (at) fieldChanged(at, str(data.fieldId), data.oldValue, data.newValue);
});

// Bulk edits, and formula values that followed a change to their task's
// inputs (custom-field/formula-values.ts).
subscribeToEvent<{ projectId?: string; changes?: unknown }>(
  "custom_field.task_values_changed",
  async (data) => {
    const projectId = str(data.projectId);
    if (!projectId || !Array.isArray(data.changes)) return;
    for (const change of data.changes as Record<string, unknown>[]) {
      const taskId = str(change?.taskId);
      if (!taskId) continue;
      fieldChanged(
        { taskId, projectId },
        str(change.fieldId),
        change.from,
        change.to,
      );
    }
  },
);

// An inspection on the task failed (completed, or amended to fail).
subscribeToEvent<Base & { checklistId?: string; criticalFailed?: unknown }>(
  "inspection.failed",
  async (data) => {
    const at = ids(data);
    const checklistId = str(data.checklistId);
    if (at && checklistId) {
      enqueueTrigger({
        ...at,
        type: "inspection_failed",
        checklistId,
        criticalFailed: data.criticalFailed === true,
      });
    }
  },
);

// The task's change request moved to another stage.
subscribeToEvent<Base & { to?: string }>(
  "change_request.stage_changed",
  async (data) => {
    const at = ids(data);
    const stage = str(data.to);
    if (at && stage) {
      enqueueTrigger({ ...at, type: "change_request_stage_changed", stage });
    }
  },
);

// An approval request ended: approved, rejected or changes requested.
subscribeToEvent<Base & { outcome?: string }>(
  "task.approval_resolved",
  async (data) => {
    const at = ids(data);
    const outcome = str(data.outcome);
    if (at && outcome) {
      enqueueTrigger({ ...at, type: "approval_resolved", outcome });
    }
  },
);

subscribeToEvent<{
  projectId?: string;
  moduleId?: string;
  added?: unknown;
}>("module.tasks_changed", async (data) => {
  const projectId = str(data.projectId);
  const moduleId = str(data.moduleId);
  if (!projectId || !moduleId || !Array.isArray(data.added)) return;
  for (const taskId of data.added) {
    if (typeof taskId === "string" && taskId) {
      enqueueTrigger({ projectId, taskId, type: "moved_to_module", moduleId });
    }
  }
});

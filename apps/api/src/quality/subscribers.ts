import { eq, inArray, or } from "drizzle-orm";
import type { AuditAction } from "../audit-log/actions";
import { type AuditInput, recordAudit, trackAudit } from "../audit-log/record";
import db from "../database";
import {
  projectTable,
  qualityActionTable,
  qualityIssueTable,
} from "../database/schema";
import { subscribeToEvent } from "../events";
import { broadcastToWorkspace } from "../ws/workspace-hints";
import { GAUGE_DUE_TYPE, GAUGE_FAILED_TYPE, notifyGaugeOwner } from "./notify";

// Side effects of inspection and Quality events: audit entries and the
// workspace hint that refreshes the Quality screens. Entries carry ids,
// numbers, outcomes and changed field names only; never notes, readings
// or other free text a reader of the audit log may not be cleared for.

type EventData = Record<string, unknown>;

const str = (value: unknown): string | null =>
  typeof value === "string" && value ? value : null;
const num = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

async function workspaceOfProject(projectId: string | null) {
  if (!projectId) return null;
  const [row] = await db
    .select({ workspaceId: projectTable.workspaceId })
    .from(projectTable)
    .where(eq(projectTable.id, projectId))
    .limit(1);
  return row?.workspaceId ?? null;
}

type Mapper = (data: EventData) => Promise<AuditInput | null>;

/** An entry about an inspection run (events name its project, not workspace). */
function inspectionEntry(
  action: AuditAction,
  metadata: (data: EventData) => Record<string, unknown>,
): Mapper {
  return async (data) => {
    const workspaceId =
      str(data.workspaceId) ?? (await workspaceOfProject(str(data.projectId)));
    const runId = str(data.runId);
    if (!workspaceId || !runId) return null;
    return {
      workspaceId,
      action,
      target: {
        type: "inspection_run",
        id: runId,
        label: str(data.checklistName),
      },
      metadata: { taskId: str(data.taskId), ...metadata(data) },
      actor: { userId: str(data.userId) },
    };
  };
}

/** An entry about an NCR, labelled with its number. */
function issueEntry(
  action: AuditAction,
  metadata: (data: EventData) => Record<string, unknown> = () => ({}),
): Mapper {
  return async (data) => {
    const workspaceId = str(data.workspaceId);
    const issueId = str(data.issueId);
    if (!workspaceId || !issueId) return null;
    return {
      workspaceId,
      action,
      target: { type: "quality_issue", id: issueId, label: str(data.number) },
      metadata: { taskId: str(data.taskId), ...metadata(data) },
      actor: { userId: str(data.userId) },
    };
  };
}

export const QUALITY_AUDIT_EVENTS: Record<string, Mapper> = {
  "inspection.completed": inspectionEntry("inspection.completed", (data) => ({
    outcome: str(data.outcome),
    score: num(data.score),
    failedCount: num(data.failedCount),
  })),
  // The amendment reason is free text and stays in the run's own history.
  "inspection.amended": inspectionEntry("inspection.amended", (data) => ({
    itemId: str(data.itemId),
  })),
  "quality.issue_created": issueEntry("quality.issue_created", (data) => ({
    severity: str(data.severity),
    source: str(data.source),
    inspectionRunId: str(data.inspectionRunId),
  })),
  "quality.issue_deleted": issueEntry("quality.issue_deleted"),
  "quality.issue_closed": issueEntry("quality.issue_closed"),
  "quality.issue_reopened": issueEntry("quality.issue_reopened"),
  "quality.disposition_set": issueEntry("quality.disposition_set", (data) => ({
    lineId: str(data.lineId),
    disposition: str(data.disposition),
    previousDisposition: str(data.previousDisposition),
  })),
  "quality.calibration_recorded": async (data) => {
    const workspaceId = str(data.workspaceId);
    const registerItemId = str(data.registerItemId);
    if (!workspaceId || !registerItemId) return null;
    return {
      workspaceId,
      action: "quality.calibration_recorded",
      target: {
        type: "gauge",
        id: registerItemId,
        label: str(data.gaugeNumber),
      },
      metadata: { recordId: str(data.recordId), result: str(data.result) },
      actor: { userId: str(data.userId) },
    };
  },
  "quality.settings_changed": async (data) => {
    const workspaceId = str(data.workspaceId);
    if (!workspaceId) return null;
    return {
      workspaceId,
      action: "quality.settings_changed",
      target: { type: "workspace", id: workspaceId },
      metadata: {
        changed: Array.isArray(data.changed)
          ? data.changed.filter((key) => typeof key === "string")
          : [],
      },
      actor: { userId: str(data.userId) },
    };
  },
};

for (const [eventName, map] of Object.entries(QUALITY_AUDIT_EVENTS)) {
  void subscribeToEvent<EventData>(eventName, async (data) => {
    if (typeof data !== "object" || data === null) return;
    await trackAudit(async () => recordAudit(await map(data)));
  });
}

/**
 * Events that change what the Quality screens show. The hint names only the
 * workspace, so an NCR in a restricted project is not revealed; each
 * member's refetch returns what they may see.
 */
export const QUALITY_HINT_EVENTS = [
  "quality.issue_created",
  "quality.issue_updated",
  "quality.issue_deleted",
  "quality.issue_closed",
  "quality.issue_reopened",
  "quality.disposition_set",
  "quality.issue_types_changed",
  "quality.gauge_types_changed",
  "quality.issue_templates_changed",
  "quality.settings_changed",
  "quality.gauge_changed",
  "quality.calibration_recorded",
  "quality.gauge_due",
] as const;

for (const eventName of QUALITY_HINT_EVENTS) {
  void subscribeToEvent<{ workspaceId?: string }>(
    eventName,
    async ({ workspaceId }) => {
      if (!workspaceId) return;
      await broadcastToWorkspace(workspaceId, {
        type: "QUALITY_CHANGED",
        workspaceId,
      });
    },
  );
}

// An NCR's title, owner and due date are its task's, and containment and the
// close checks follow its actions' tasks: a change to one of those tasks
// refreshes the Quality screens too. Any other task costs one indexed lookup.
const TASK_EVENTS = [
  "task.status_changed",
  "task.reopened",
  "task.deleted",
  "task.restored",
  "task.title_changed",
  "task.due_date_changed",
  "task.assignee_changed",
  "task.unassigned",
] as const;

async function hintForTasks(taskIds: readonly string[]) {
  const rows = await db
    .selectDistinct({ workspaceId: qualityIssueTable.workspaceId })
    .from(qualityIssueTable)
    .leftJoin(
      qualityActionTable,
      eq(qualityActionTable.issueId, qualityIssueTable.id),
    )
    .where(
      or(
        inArray(qualityIssueTable.taskId, [...taskIds]),
        inArray(qualityActionTable.taskId, [...taskIds]),
      ),
    );
  for (const { workspaceId } of rows) {
    await broadcastToWorkspace(workspaceId, {
      type: "QUALITY_CHANGED",
      workspaceId,
    });
  }
}

for (const eventName of TASK_EVENTS) {
  void subscribeToEvent<{ taskId?: string }>(eventName, async (data) => {
    if (data?.taskId) await hintForTasks([data.taskId]);
  });
}

void subscribeToEvent<{ taskIds?: string[] }>(
  "task.automation_applied",
  async (data) => {
    if (data?.taskIds?.length) await hintForTasks(data.taskIds);
  },
);

// The person who looks after a gauge hears of a failed calibration and of a
// due date. The calibration task can't tell them: it is opened in their own
// name, and nobody is notified of what they did themselves.
void subscribeToEvent<EventData>("quality.gauge_due", async (data) => {
  const workspaceId = str(data.workspaceId);
  const registerItemId = str(data.registerItemId);
  if (!workspaceId || !registerItemId) return;
  // A failed calibration was announced when it was recorded.
  if (data.failed === true) return;
  await notifyGaugeOwner({ type: GAUGE_DUE_TYPE, workspaceId, registerItemId });
});

void subscribeToEvent<EventData>("quality.gauge_failed", async (data) => {
  const workspaceId = str(data.workspaceId);
  const registerItemId = str(data.registerItemId);
  if (!workspaceId || !registerItemId) return;
  await notifyGaugeOwner({
    type: GAUGE_FAILED_TYPE,
    workspaceId,
    registerItemId,
    actorId: str(data.userId),
  });
});

// A task moved to another project takes its NCR along, so lists, search and
// the permission checks use the project the task is in now. Readers also go
// through the task's current project, so this only keeps the copy in step.
void subscribeToEvent<{ taskId?: string; toProjectId?: string }>(
  "task.moved",
  async ({ taskId, toProjectId }) => {
    if (!taskId || !toProjectId) return;
    await db
      .update(qualityIssueTable)
      .set({ projectId: toProjectId })
      .where(eq(qualityIssueTable.taskId, taskId));
  },
);

// A stock document that carries out an NCR line was approved and posted, or
// voided: the line's lot follows (a voided scrap holds it again), and the
// NCR screens refresh. A closed NCR is left as it was.
for (const eventName of [
  "inventory.document_posted",
  "inventory.document_voided",
] as const) {
  void subscribeToEvent<{ documentId?: string; userId?: string | null }>(
    eventName,
    async ({ documentId, userId }) => {
      if (!documentId) return;
      const { settleCarriedOutLots } = await import("./carry-out");
      await settleCarriedOutLots(documentId, userId ?? null);
    },
  );
}

import { asc, eq, inArray } from "drizzle-orm";
import db from "../database";
import {
  columnTable,
  customFieldValueTable,
  estimatePointTable,
  labelTable,
  projectTable,
  taskTable,
  workspaceTable,
} from "../database/schema";
import { assigneeIdsOfTasks } from "../task/assignees";
import { resolveTimezone } from "../utils/zoned-date";
import type { TaskFacts } from "./evaluate";

// Reads what conditions, templates and actions need about one task.

export type LoadedTask = TaskFacts & {
  workspaceId: string;
  timezone: string;
  archivedAt: Date | null;
  deletedAt: Date | null;
  projectArchivedAt: Date | null;
  projectDeletedAt: Date | null;
};

const taskColumns = {
  id: taskTable.id,
  projectId: taskTable.projectId,
  number: taskTable.number,
  title: taskTable.title,
  status: taskTable.status,
  columnId: taskTable.columnId,
  priority: taskTable.priority,
  dueDate: taskTable.dueDate,
  estimatePointId: taskTable.estimatePointId,
  estimate: estimatePointTable.numericValue,
  createdBy: taskTable.createdBy,
  archivedAt: taskTable.archivedAt,
  deletedAt: taskTable.deletedAt,
  projectSlug: projectTable.slug,
  projectName: projectTable.name,
  leadId: projectTable.leadUserId,
  projectArchivedAt: projectTable.archivedAt,
  projectDeletedAt: projectTable.deletedAt,
  workspaceId: projectTable.workspaceId,
  timezone: workspaceTable.timezone,
};

/**
 * Facts of many tasks at once (the timer job checks conditions on a batch
 * before it runs anything): four queries for the whole batch.
 */
export async function loadTasksFacts(
  taskIds: readonly string[],
): Promise<LoadedTask[]> {
  if (taskIds.length === 0) return [];
  const ids = [...new Set(taskIds)];
  const rows = await db
    .select(taskColumns)
    .from(taskTable)
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .innerJoin(workspaceTable, eq(workspaceTable.id, projectTable.workspaceId))
    .leftJoin(
      estimatePointTable,
      eq(estimatePointTable.id, taskTable.estimatePointId),
    )
    .where(inArray(taskTable.id, ids));
  if (rows.length === 0) return [];
  const [assignees, labels, fields] = await Promise.all([
    assigneeIdsOfTasks(ids),
    db
      .select({ taskId: labelTable.taskId, name: labelTable.name })
      .from(labelTable)
      .where(inArray(labelTable.taskId, ids)),
    db
      .select({
        taskId: customFieldValueTable.taskId,
        fieldId: customFieldValueTable.fieldId,
        value: customFieldValueTable.value,
      })
      .from(customFieldValueTable)
      .where(inArray(customFieldValueTable.taskId, ids)),
  ]);
  const labelsOf = new Map<string, string[]>();
  for (const label of labels) {
    if (!label.taskId) continue;
    labelsOf.set(label.taskId, [
      ...(labelsOf.get(label.taskId) ?? []),
      label.name,
    ]);
  }
  const fieldsOf = new Map<string, Record<string, string | null>>();
  for (const field of fields) {
    const entry = fieldsOf.get(field.taskId) ?? {};
    entry[field.fieldId] = field.value;
    fieldsOf.set(field.taskId, entry);
  }
  return rows.map(({ estimatePointId, estimate, timezone, ...rest }) => ({
    ...rest,
    priority: rest.priority ?? "no-priority",
    estimate: estimate ?? null,
    estimateSet: estimatePointId !== null,
    assigneeIds: assignees.get(rest.id) ?? [],
    labels: labelsOf.get(rest.id) ?? [],
    customFields: fieldsOf.get(rest.id) ?? {},
    timezone: resolveTimezone(timezone),
  }));
}

/** The project a rule belongs to, for runs that have no task. */
export type ProjectFacts = {
  id: string;
  workspaceId: string;
  name: string;
  slug: string;
  leadId: string | null;
  timezone: string;
  archivedAt: Date | null;
  deletedAt: Date | null;
};

export async function loadProjectFacts(
  projectId: string,
): Promise<ProjectFacts | null> {
  const [row] = await db
    .select({
      id: projectTable.id,
      workspaceId: projectTable.workspaceId,
      name: projectTable.name,
      slug: projectTable.slug,
      leadId: projectTable.leadUserId,
      timezone: workspaceTable.timezone,
      archivedAt: projectTable.archivedAt,
      deletedAt: projectTable.deletedAt,
    })
    .from(projectTable)
    .innerJoin(workspaceTable, eq(workspaceTable.id, projectTable.workspaceId))
    .where(eq(projectTable.id, projectId))
    .limit(1);
  return row ? { ...row, timezone: resolveTimezone(row.timezone) } : null;
}

export async function loadTaskFacts(
  taskId: string,
): Promise<LoadedTask | null> {
  const [row] = await db
    .select({
      id: taskTable.id,
      projectId: taskTable.projectId,
      number: taskTable.number,
      title: taskTable.title,
      status: taskTable.status,
      columnId: taskTable.columnId,
      priority: taskTable.priority,
      dueDate: taskTable.dueDate,
      estimatePointId: taskTable.estimatePointId,
      estimate: estimatePointTable.numericValue,
      createdBy: taskTable.createdBy,
      archivedAt: taskTable.archivedAt,
      deletedAt: taskTable.deletedAt,
      projectSlug: projectTable.slug,
      projectName: projectTable.name,
      leadId: projectTable.leadUserId,
      projectArchivedAt: projectTable.archivedAt,
      projectDeletedAt: projectTable.deletedAt,
      workspaceId: projectTable.workspaceId,
      timezone: workspaceTable.timezone,
    })
    .from(taskTable)
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .innerJoin(workspaceTable, eq(workspaceTable.id, projectTable.workspaceId))
    .leftJoin(
      estimatePointTable,
      eq(estimatePointTable.id, taskTable.estimatePointId),
    )
    .where(eq(taskTable.id, taskId))
    .limit(1);
  if (!row) return null;

  const [assignees, labels, fields] = await Promise.all([
    assigneeIdsOfTasks([taskId]),
    db
      .select({ name: labelTable.name })
      .from(labelTable)
      .where(eq(labelTable.taskId, taskId)),
    db
      .select({
        fieldId: customFieldValueTable.fieldId,
        value: customFieldValueTable.value,
      })
      .from(customFieldValueTable)
      .where(eq(customFieldValueTable.taskId, taskId)),
  ]);

  const { estimatePointId, estimate, timezone, ...rest } = row;
  return {
    ...rest,
    priority: row.priority ?? "no-priority",
    estimate: estimate ?? null,
    estimateSet: estimatePointId !== null,
    assigneeIds: assignees.get(taskId) ?? [],
    labels: labels.map((label) => label.name),
    customFields: Object.fromEntries(
      fields.map((field) => [field.fieldId, field.value]),
    ),
    timezone: resolveTimezone(timezone),
  };
}

export type ProjectColumn = {
  id: string;
  slug: string;
  name: string;
  group: string;
  isFinal: boolean;
};

export async function loadColumns(projectId: string): Promise<ProjectColumn[]> {
  return db
    .select({
      id: columnTable.id,
      slug: columnTable.slug,
      name: columnTable.name,
      group: columnTable.group,
      isFinal: columnTable.isFinal,
    })
    .from(columnTable)
    .where(eq(columnTable.projectId, projectId))
    .orderBy(asc(columnTable.position));
}

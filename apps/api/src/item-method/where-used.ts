import { and, asc, eq, inArray, isNull, ne, or } from "drizzle-orm";
import db from "../database";
import {
  changeRequestTable,
  columnTable,
  inspectionChecklistTable,
  itemMethodLineTable,
  itemMethodOperationTable,
  itemMethodTable,
  itemOperationToolTable,
  itemTable,
  projectTable,
  recordTaskLinkTable,
  taskItemTable,
  taskTable,
} from "../database/schema";
import { notHiddenProject, withUnreadTasks } from "../project/visibility";
import { taskColumnJoin, taskGroupSql } from "../task/scope";
import { formatTaskKey } from "../task-activity/task-snapshot";
import { decimalText } from "./read";
import { ITEM_RECORD_TYPE } from "./types";

// "Where it is used": every place that would feel a change to this item.
// - parent BOMs: live (active or draft) methods whose lines use it, with the
//   change request that owns a draft;
// - operations that need it as a tool;
// - tasks (and their projects) that link it, through task_item or a record
//   link, never from projects hidden from the caller;
// - inspection checklists named by the item's own live operations;
// - open change requests that own a draft of the item.
// Informational; capped per group so a popular part stays cheap.

export const WHERE_USED_LIMIT = 200;

export type WhereUsedOptions = {
  /** Projects the caller can't see; their tasks and checklists drop out. */
  hiddenProjectIds?: readonly string[];
  limit?: number;
};

export async function listWhereUsed(
  workspaceId: string,
  itemId: string,
  options: WhereUsedOptions = {},
) {
  const hidden = options.hiddenProjectIds ?? [];
  const limit = Math.min(options.limit ?? WHERE_USED_LIMIT, WHERE_USED_LIMIT);

  const parents = await db
    .select({
      lineId: itemMethodLineTable.id,
      quantity: itemMethodLineTable.quantity,
      lineType: itemMethodLineTable.lineType,
      methodId: itemMethodTable.id,
      methodVersion: itemMethodTable.version,
      methodStatus: itemMethodTable.status,
      changeId: itemMethodTable.changeId,
      changeNumber: changeRequestTable.number,
      changeStage: changeRequestTable.stage,
      changeProjectId: taskTable.projectId,
      changeTaskDeletedAt: taskTable.deletedAt,
      itemId: itemTable.id,
      number: itemTable.number,
      revision: itemTable.revision,
      name: itemTable.name,
      revisionStatus: itemTable.revisionStatus,
    })
    .from(itemMethodLineTable)
    .innerJoin(
      itemMethodTable,
      eq(itemMethodTable.id, itemMethodLineTable.methodId),
    )
    .innerJoin(itemTable, eq(itemTable.id, itemMethodLineTable.parentItemId))
    .leftJoin(
      changeRequestTable,
      eq(changeRequestTable.id, itemMethodTable.changeId),
    )
    // The change request's task: its project decides whether the caller may
    // see which change owns a draft.
    .leftJoin(taskTable, eq(taskTable.id, changeRequestTable.taskId))
    .where(
      and(
        eq(itemMethodLineTable.workspaceId, workspaceId),
        eq(itemMethodLineTable.componentItemId, itemId),
        ne(itemMethodTable.status, "archived"),
      ),
    )
    .orderBy(asc(itemTable.number), asc(itemMethodTable.version))
    .limit(limit + 1);

  const tools = await db
    .select({
      operationId: itemMethodOperationTable.id,
      operationName: itemMethodOperationTable.name,
      methodId: itemMethodTable.id,
      methodVersion: itemMethodTable.version,
      methodStatus: itemMethodTable.status,
      itemId: itemTable.id,
      number: itemTable.number,
      revision: itemTable.revision,
      name: itemTable.name,
    })
    .from(itemOperationToolTable)
    .innerJoin(
      itemMethodOperationTable,
      eq(itemMethodOperationTable.id, itemOperationToolTable.operationId),
    )
    .innerJoin(
      itemMethodTable,
      eq(itemMethodTable.id, itemMethodOperationTable.methodId),
    )
    .innerJoin(itemTable, eq(itemTable.id, itemMethodTable.itemId))
    .where(
      and(
        eq(itemOperationToolTable.workspaceId, workspaceId),
        eq(itemOperationToolTable.toolItemId, itemId),
        ne(itemMethodTable.status, "archived"),
      ),
    )
    .orderBy(asc(itemTable.number), asc(itemMethodTable.version))
    .limit(limit + 1);

  const unread = await withUnreadTasks(hidden);
  const taskColumns = {
    taskId: taskTable.id,
    title: taskTable.title,
    taskNumber: taskTable.number,
    status: taskTable.status,
    group: taskGroupSql,
    columnName: columnTable.name,
    archivedAt: taskTable.archivedAt,
    projectId: projectTable.id,
    projectName: projectTable.name,
    slug: projectTable.slug,
  };
  const [linkedByItem, linkedByRecord] = await Promise.all([
    db
      .select({ ...taskColumns, role: taskItemTable.role })
      .from(taskItemTable)
      .innerJoin(taskTable, eq(taskTable.id, taskItemTable.taskId))
      .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
      .leftJoin(columnTable, taskColumnJoin)
      .where(
        and(
          eq(taskItemTable.workspaceId, workspaceId),
          eq(taskItemTable.itemId, itemId),
          eq(projectTable.workspaceId, workspaceId),
          isNull(taskTable.deletedAt),
          isNull(projectTable.deletedAt),
          notHiddenProject(projectTable.id, unread),
        ),
      )
      .orderBy(asc(taskTable.id))
      .limit(limit + 1),
    db
      .select({ ...taskColumns, role: recordTaskLinkTable.role })
      .from(recordTaskLinkTable)
      .innerJoin(taskTable, eq(taskTable.id, recordTaskLinkTable.taskId))
      .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
      .leftJoin(columnTable, taskColumnJoin)
      .where(
        and(
          eq(recordTaskLinkTable.workspaceId, workspaceId),
          eq(recordTaskLinkTable.recordType, ITEM_RECORD_TYPE),
          eq(recordTaskLinkTable.recordId, itemId),
          eq(projectTable.workspaceId, workspaceId),
          isNull(taskTable.deletedAt),
          isNull(projectTable.deletedAt),
          notHiddenProject(projectTable.id, unread),
        ),
      )
      .orderBy(asc(taskTable.id))
      .limit(limit + 1),
  ]);
  const taskById = new Map<
    string,
    Omit<(typeof linkedByItem)[number], "role"> & { role: string }
  >();
  for (const row of [...linkedByItem, ...linkedByRecord]) {
    if (!taskById.has(row.taskId)) taskById.set(row.taskId, row);
  }
  const taskRows = [...taskById.values()];
  const projects = new Map<
    string,
    { id: string; name: string; taskCount: number }
  >();
  for (const row of taskRows) {
    const project = projects.get(row.projectId) ?? {
      id: row.projectId,
      name: row.projectName,
      taskCount: 0,
    };
    project.taskCount++;
    projects.set(row.projectId, project);
  }

  const checklists = await db
    .selectDistinct({
      id: inspectionChecklistTable.id,
      name: inspectionChecklistTable.name,
      projectId: inspectionChecklistTable.projectId,
      archived: inspectionChecklistTable.archivedAt,
    })
    .from(itemMethodOperationTable)
    .innerJoin(
      itemMethodTable,
      eq(itemMethodTable.id, itemMethodOperationTable.methodId),
    )
    .innerJoin(
      inspectionChecklistTable,
      eq(
        inspectionChecklistTable.id,
        itemMethodOperationTable.inspectionChecklistId,
      ),
    )
    .where(
      and(
        eq(itemMethodTable.itemId, itemId),
        eq(inspectionChecklistTable.workspaceId, workspaceId),
        ne(itemMethodTable.status, "archived"),
        notHiddenProject(inspectionChecklistTable.projectId, hidden),
      ),
    )
    .limit(limit + 1);

  const hiddenSet = new Set(hidden);
  // A change request in a project hidden from the caller (or in the trash)
  // stays unnamed: the draft line shows, its owner does not.
  const visibleChange = (row: (typeof parents)[number]) =>
    Boolean(
      row.changeId &&
        row.changeNumber &&
        row.changeProjectId &&
        !row.changeTaskDeletedAt &&
        !hiddenSet.has(row.changeProjectId),
    );
  const changeIds = [
    ...new Set(
      parents
        .filter(visibleChange)
        .map((row) => row.changeId)
        .filter((id): id is string => id !== null),
    ),
  ];
  const ownDrafts = await db
    .select({ changeId: itemMethodTable.changeId })
    .from(itemMethodTable)
    .where(
      and(
        eq(itemMethodTable.itemId, itemId),
        eq(itemMethodTable.status, "draft"),
      ),
    );
  for (const row of ownDrafts) {
    if (row.changeId && !changeIds.includes(row.changeId)) {
      changeIds.push(row.changeId);
    }
  }
  const changes = changeIds.length
    ? await db
        .select({
          id: changeRequestTable.id,
          number: changeRequestTable.number,
          stage: changeRequestTable.stage,
          taskId: changeRequestTable.taskId,
          projectId: taskTable.projectId,
        })
        .from(changeRequestTable)
        .innerJoin(taskTable, eq(taskTable.id, changeRequestTable.taskId))
        .where(
          and(
            eq(changeRequestTable.workspaceId, workspaceId),
            inArray(changeRequestTable.id, changeIds),
            or(
              eq(changeRequestTable.stage, "draft"),
              eq(changeRequestTable.stage, "in_review"),
              eq(changeRequestTable.stage, "approved"),
            ),
            isNull(taskTable.deletedAt),
            notHiddenProject(taskTable.projectId, hidden),
          ),
        )
        .orderBy(asc(changeRequestTable.number))
    : [];

  return {
    itemId,
    parents: parents.slice(0, limit).map((row) => ({
      lineId: row.lineId,
      quantity: decimalText(row.quantity),
      lineType: row.lineType,
      method: {
        id: row.methodId,
        version: row.methodVersion,
        status: row.methodStatus,
      },
      item: {
        id: row.itemId,
        number: row.number,
        revision: row.revision,
        name: row.name,
        revisionStatus: row.revisionStatus,
      },
      changeRequest:
        row.changeId && row.changeNumber && visibleChange(row)
          ? {
              id: row.changeId,
              number: row.changeNumber,
              stage: row.changeStage ?? "draft",
            }
          : null,
    })),
    tools: tools.slice(0, limit).map((row) => ({
      operationId: row.operationId,
      operationName: row.operationName,
      method: {
        id: row.methodId,
        version: row.methodVersion,
        status: row.methodStatus,
      },
      item: {
        id: row.itemId,
        number: row.number,
        revision: row.revision,
        name: row.name,
      },
    })),
    tasks: taskRows.slice(0, limit).map((row) => ({
      taskId: row.taskId,
      key: formatTaskKey(row.slug, row.taskNumber),
      title: row.title,
      status: row.status,
      statusName: row.columnName ?? null,
      group: row.group,
      archived: row.archivedAt !== null,
      projectId: row.projectId,
      projectName: row.projectName,
      role: row.role,
    })),
    projects: [...projects.values()].sort((a, b) =>
      a.name.localeCompare(b.name),
    ),
    inspectionChecklists: checklists.slice(0, limit).map((row) => ({
      id: row.id,
      name: row.name,
      projectId: row.projectId,
      archived: row.archived !== null,
    })),
    changeRequests: changes.map((row) => ({
      id: row.id,
      number: row.number,
      stage: row.stage,
      taskId: row.taskId,
      projectId: row.projectId,
    })),
    truncated:
      parents.length > limit ||
      tools.length > limit ||
      taskRows.length > limit ||
      checklists.length > limit,
  };
}

export type WhereUsed = Awaited<ReturnType<typeof listWhereUsed>>;

import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  changeRequestTable,
  columnTable,
  favoriteTable,
  maintenanceOrderTable,
  projectTable,
  qualityIssueTable,
  recentVisitTable,
  recordEventTable,
  recordTaskLinkTable,
  serviceJobTable,
  taskTable,
  workInstructionRunTable,
  workOrderOperationTable,
  workOrderTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { notHiddenProject } from "../project/visibility";
import { recordEvent } from "../record-event/service";
import { removeRecordFileData } from "../record-file/service";
import {
  insertTaskInTransaction,
  prepareTaskCreate,
  publishTaskCreated,
} from "../task/controllers/create-task";
import { landingColumns, openToNewTasks } from "../task/landing";
import {
  entryColumn,
  PLANNED_STATUS,
  taskColumnJoin,
  taskGroupSql,
} from "../task/scope";
import { formatTaskKey } from "../task-activity/task-snapshot";

// Links between app records and tasks (record_task_link). The record owns
// its status; a linked task is for discussion, assignment, approval and
// board visibility. Links are keyed by record type and id, and both ends are
// checked against the workspace: a link never crosses workspaces.

export type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Writer = Pick<Transaction, "select" | "insert" | "delete">;

export const RECORD_LINK_ROLES = ["related", "created_from"] as const;
export type RecordLinkRole = (typeof RECORD_LINK_ROLES)[number];

/** Most tasks one record may link. */
export const MAX_TASKS_PER_RECORD = 200;

export const TASK_NOT_FOUND =
  "Unknown task, a task in the trash, or one in a project the caller can't see";

export type RecordRef = {
  workspaceId: string;
  recordType: string;
  recordId: string;
};

type TaskRef = {
  id: string;
  title: string;
  number: number | null;
  projectId: string;
  slug: string;
};

/** The live task when it belongs to the workspace, else null. */
export async function loadWorkspaceTask(
  reader: Pick<Transaction, "select">,
  workspaceId: string,
  taskId: string,
): Promise<TaskRef | null> {
  const [task] = await reader
    .select({
      id: taskTable.id,
      title: taskTable.title,
      number: taskTable.number,
      projectId: taskTable.projectId,
      slug: projectTable.slug,
    })
    .from(taskTable)
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(
      and(
        eq(taskTable.id, taskId),
        eq(projectTable.workspaceId, workspaceId),
        isNull(taskTable.deletedAt),
        isNull(projectTable.deletedAt),
      ),
    )
    .limit(1);
  return task ?? null;
}

async function linkCount(reader: Pick<Transaction, "select">, ref: RecordRef) {
  const [row] = await reader
    .select({ count: sql<number>`count(*)::int` })
    .from(recordTaskLinkTable)
    .where(
      and(
        eq(recordTaskLinkTable.recordType, ref.recordType),
        eq(recordTaskLinkTable.recordId, ref.recordId),
      ),
    );
  return row?.count ?? 0;
}

/**
 * Links the record to the task inside `tx` and writes the record's history.
 * The task must be a live task of the record's workspace (404 otherwise).
 * Linking twice changes nothing. Returns whether a new link was written.
 */
export async function linkRecordToTask(
  tx: Writer,
  input: RecordRef & {
    taskId: string;
    userId: string | null;
    role?: RecordLinkRole;
  },
): Promise<{ linked: boolean; task: TaskRef }> {
  const task = await loadWorkspaceTask(tx, input.workspaceId, input.taskId);
  if (!task) throw new HTTPException(404, { message: TASK_NOT_FOUND });
  if ((await linkCount(tx, input)) >= MAX_TASKS_PER_RECORD) {
    throw new HTTPException(400, {
      message: `A record links at most ${MAX_TASKS_PER_RECORD} tasks`,
    });
  }
  const inserted = await tx
    .insert(recordTaskLinkTable)
    .values({
      workspaceId: input.workspaceId,
      recordType: input.recordType,
      recordId: input.recordId,
      taskId: input.taskId,
      role: input.role ?? "related",
      createdBy: input.userId,
    })
    .onConflictDoNothing()
    .returning({ taskId: recordTaskLinkTable.taskId });
  if (inserted.length > 0) {
    await recordEvent(tx, {
      workspaceId: input.workspaceId,
      recordType: input.recordType,
      recordId: input.recordId,
      action: "task_linked",
      actorId: input.userId,
      changes: {
        task: {
          id: task.id,
          key: formatTaskKey(task.slug, task.number),
          title: task.title,
        },
      },
    });
  }
  return { linked: inserted.length > 0, task };
}

/** Removes the link inside `tx`; returns whether one existed. */
export async function unlinkRecordFromTask(
  tx: Writer,
  input: RecordRef & { taskId: string; userId: string | null },
): Promise<boolean> {
  const removed = await tx
    .delete(recordTaskLinkTable)
    .where(
      and(
        eq(recordTaskLinkTable.workspaceId, input.workspaceId),
        eq(recordTaskLinkTable.recordType, input.recordType),
        eq(recordTaskLinkTable.recordId, input.recordId),
        eq(recordTaskLinkTable.taskId, input.taskId),
      ),
    )
    .returning({ taskId: recordTaskLinkTable.taskId });
  if (removed.length === 0) return false;
  const task = await loadWorkspaceTask(tx, input.workspaceId, input.taskId);
  await recordEvent(tx, {
    workspaceId: input.workspaceId,
    recordType: input.recordType,
    recordId: input.recordId,
    action: "task_unlinked",
    actorId: input.userId,
    changes: {
      task: task
        ? {
            id: task.id,
            key: formatTaskKey(task.slug, task.number),
            title: task.title,
          }
        : { id: input.taskId },
    },
  });
  return true;
}

/**
 * A record's history with the linked tasks the reader may not read unnamed:
 * those of `hidden` projects, and ones that are gone when there are any.
 */
export async function hideUnreadTasks<
  T extends { changes: Record<string, unknown> },
>(events: T[], hidden: readonly string[]): Promise<T[]> {
  const taskOf = ({ changes }: T) =>
    (changes.task as { id?: unknown } | null | undefined)?.id;
  const ids = events
    .map(taskOf)
    .filter((id): id is string => typeof id === "string");
  if (hidden.length === 0 || ids.length === 0) return events;
  const rows = await db
    .select({ id: taskTable.id })
    .from(taskTable)
    .where(
      and(
        inArray(taskTable.id, [...new Set(ids)]),
        notHiddenProject(taskTable.projectId, hidden),
      ),
    );
  const readable = new Set(rows.map((row) => row.id));
  return events.map((event) => {
    const id = taskOf(event);
    return typeof id !== "string" || readable.has(id)
      ? event
      : { ...event, changes: { ...event.changes, task: { id } } };
  });
}

/**
 * The record's linked tasks the caller may see: live tasks in live projects
 * outside `hidden`, oldest link first.
 */
export async function listTasksForRecord(
  input: RecordRef & { hidden: readonly string[] },
) {
  const rows = await db
    .select({
      taskId: taskTable.id,
      title: taskTable.title,
      number: taskTable.number,
      status: taskTable.status,
      group: taskGroupSql,
      dueDate: taskTable.dueDate,
      archivedAt: taskTable.archivedAt,
      projectId: projectTable.id,
      projectName: projectTable.name,
      slug: projectTable.slug,
      columnName: columnTable.name,
      role: recordTaskLinkTable.role,
      linkedAt: recordTaskLinkTable.createdAt,
    })
    .from(recordTaskLinkTable)
    .innerJoin(taskTable, eq(taskTable.id, recordTaskLinkTable.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .leftJoin(columnTable, taskColumnJoin)
    .where(
      and(
        eq(recordTaskLinkTable.workspaceId, input.workspaceId),
        eq(recordTaskLinkTable.recordType, input.recordType),
        eq(recordTaskLinkTable.recordId, input.recordId),
        eq(projectTable.workspaceId, input.workspaceId),
        isNull(taskTable.deletedAt),
        isNull(projectTable.deletedAt),
        notHiddenProject(projectTable.id, input.hidden),
      ),
    )
    .orderBy(asc(recordTaskLinkTable.createdAt), asc(taskTable.id));
  return rows.map((row) => ({
    taskId: row.taskId,
    key: formatTaskKey(row.slug, row.number),
    title: row.title,
    status: row.status,
    statusName: row.columnName ?? null,
    group: row.group,
    dueDate: row.dueDate,
    archived: row.archivedAt !== null,
    projectId: row.projectId,
    projectName: row.projectName,
    role: row.role as RecordLinkRole,
    linkedAt: row.linkedAt,
  }));
}

/**
 * The links of a task (type, id, role), oldest first. A link can outlive its
 * record, so callers load the records through the registry and drop the ids
 * that no longer load (app-record/index.ts does).
 */
export async function listRecordsForTask(workspaceId: string, taskId: string) {
  return db
    .select({
      recordType: recordTaskLinkTable.recordType,
      recordId: recordTaskLinkTable.recordId,
      role: recordTaskLinkTable.role,
      linkedAt: recordTaskLinkTable.createdAt,
    })
    .from(recordTaskLinkTable)
    .where(
      and(
        eq(recordTaskLinkTable.workspaceId, workspaceId),
        eq(recordTaskLinkTable.taskId, taskId),
      ),
    )
    .orderBy(asc(recordTaskLinkTable.createdAt))
    .limit(MAX_TASKS_PER_RECORD);
}

/** Where a task made from a record starts: `status`, or the entry column. */
async function startingStatus(
  reader: Pick<Transaction, "select">,
  projectId: string,
  status: string | undefined,
) {
  if (status) return status;
  const columns = await landingColumns(reader, projectId);
  return entryColumn(columns.filter(openToNewTasks))?.slug ?? PLANNED_STATUS;
}

/**
 * Creates a task in `projectId` and links it to the record (role
 * created_from) in one transaction, then publishes task.created. The caller
 * checks task:create and project visibility; this checks the project is in
 * the record's workspace.
 */
export async function createTaskFromRecord(
  input: RecordRef & {
    projectId: string;
    userId: string;
    title: string;
    description?: string;
    dueDate?: Date;
    status?: string;
    assigneeIds?: string[];
  },
) {
  const [project] = await db
    .select({ workspaceId: projectTable.workspaceId })
    .from(projectTable)
    .where(
      and(eq(projectTable.id, input.projectId), isNull(projectTable.deletedAt)),
    )
    .limit(1);
  if (!project || project.workspaceId !== input.workspaceId) {
    throw new HTTPException(404, { message: "Project not found" });
  }
  const prepared = await prepareTaskCreate({
    projectId: input.projectId,
    currentUserId: input.userId,
    assigneeIds: input.assigneeIds ?? [],
    title: input.title,
    description: input.description,
    dueDate: input.dueDate,
    status: await startingStatus(db, input.projectId, input.status),
  });
  const task = await db.transaction(async (tx) => {
    const created = await insertTaskInTransaction(tx, prepared);
    await linkRecordToTask(tx, {
      workspaceId: input.workspaceId,
      recordType: input.recordType,
      recordId: input.recordId,
      taskId: created.id,
      userId: input.userId,
      role: "created_from",
    });
    return created;
  });
  await publishTaskCreated(task, prepared, { source: "app_record" });
  await publishEvent("record.task_linked", {
    workspaceId: input.workspaceId,
    recordType: input.recordType,
    recordId: input.recordId,
    taskId: task.id,
    projectId: task.projectId,
    userId: input.userId,
  });
  return task;
}

/** The favourite and recent-visit id of an app record. */
export function appRecordEntityId(recordType: string, recordId: string) {
  return `${recordType}:${recordId}`;
}

/**
 * Removes everything the platform keeps about a record: its task links,
 * history, favourites and recent visits. Apps call it inside the
 * transaction that deletes the record (records have no foreign key here),
 * and may then write one "deleted" history entry, which is kept until the
 * workspace goes. Linked tasks stay.
 */
export async function removeRecordData(tx: Writer, ref: RecordRef) {
  await removeRecordsData(tx, ref.workspaceId, ref.recordType, [ref.recordId]);
}

async function removeRecordsData(
  tx: Writer,
  workspaceId: string,
  recordType: string,
  recordIds: readonly string[],
) {
  if (recordIds.length === 0) return;
  const ids = [...recordIds];
  await tx
    .delete(recordTaskLinkTable)
    .where(
      and(
        eq(recordTaskLinkTable.workspaceId, workspaceId),
        eq(recordTaskLinkTable.recordType, recordType),
        inArray(recordTaskLinkTable.recordId, ids),
      ),
    );
  await tx
    .delete(recordEventTable)
    .where(
      and(
        eq(recordEventTable.workspaceId, workspaceId),
        eq(recordEventTable.recordType, recordType),
        inArray(recordEventTable.recordId, ids),
      ),
    );
  const entityIds = ids.map((id) => appRecordEntityId(recordType, id));
  await tx
    .delete(favoriteTable)
    .where(
      and(
        eq(favoriteTable.workspaceId, workspaceId),
        eq(favoriteTable.entityType, "app_record"),
        inArray(favoriteTable.entityId, entityIds),
      ),
    );
  await tx
    .delete(recentVisitTable)
    .where(
      and(
        eq(recentVisitTable.workspaceId, workspaceId),
        eq(recentVisitTable.entityType, "app_record"),
        inArray(recentVisitTable.entityId, entityIds),
      ),
    );
  // wave2-H: the records' files (bytes queued for the sweep), fields, tags
  // and comments.
  await removeRecordFileData(tx, workspaceId, recordType, ids);
}

/**
 * Before tasks are deleted for good: the records that live and die with a
 * task (an NCR, a maintenance order, a change request) go by foreign-key
 * cascade, so their platform data is removed here, inside the transaction
 * that deletes the tasks. Links where a deleted task is the task side
 * cascade on their own. A change request's draft methods and unreleased new
 * items would only lose their owner by the cascade, so they go first.
 */
export async function removeTaskOwnedRecordData(
  tx: Transaction,
  taskIds: readonly string[],
) {
  if (taskIds.length === 0) return;
  const ids = [...taskIds];
  const changeRequests = await tx
    .select({
      id: changeRequestTable.id,
      workspaceId: changeRequestTable.workspaceId,
    })
    .from(changeRequestTable)
    .where(inArray(changeRequestTable.taskId, ids));
  if (changeRequests.length > 0) {
    // Imported here: change requests build on items, which import this
    // module, so a static import would close a cycle.
    const { discardChangeRequestDrafts } = await import(
      "../change-request/affected-items"
    );
    await discardChangeRequestDrafts(
      tx,
      changeRequests.map((row) => row.id),
    );
  }
  const owned = [
    ...changeRequests.map((row) => ({
      ...row,
      recordType: "change_request",
    })),
    ...(
      await tx
        .select({
          id: qualityIssueTable.id,
          workspaceId: qualityIssueTable.workspaceId,
        })
        .from(qualityIssueTable)
        .where(inArray(qualityIssueTable.taskId, ids))
    ).map((row) => ({ ...row, recordType: "quality_issue" })),
    ...(
      await tx
        .select({
          id: maintenanceOrderTable.id,
          workspaceId: maintenanceOrderTable.workspaceId,
        })
        .from(maintenanceOrderTable)
        .where(inArray(maintenanceOrderTable.taskId, ids))
    ).map((row) => ({ ...row, recordType: "maintenance_order" })),
    // Runs of a work instruction, for the task or its work order: their
    // photos belong to them.
    ...(
      await tx
        .select({
          id: workInstructionRunTable.id,
          workspaceId: workInstructionRunTable.workspaceId,
        })
        .from(workInstructionRunTable)
        .leftJoin(
          workOrderOperationTable,
          eq(workOrderOperationTable.id, workInstructionRunTable.operationId),
        )
        .leftJoin(
          workOrderTable,
          eq(workOrderTable.id, workOrderOperationTable.workOrderId),
        )
        .where(
          or(
            inArray(workInstructionRunTable.taskId, ids),
            inArray(workOrderTable.taskId, ids),
          ),
        )
    ).map((row) => ({ ...row, recordType: "work_instruction_run" })),
    ...(
      await tx
        .select({
          id: workOrderTable.id,
          workspaceId: workOrderTable.workspaceId,
        })
        .from(workOrderTable)
        .where(inArray(workOrderTable.taskId, ids))
    ).map((row) => ({ ...row, recordType: "work_order" })),
    // Photos and files added at an operation on the floor.
    ...(
      await tx
        .select({
          id: workOrderOperationTable.id,
          workspaceId: workOrderOperationTable.workspaceId,
        })
        .from(workOrderOperationTable)
        .innerJoin(
          workOrderTable,
          eq(workOrderTable.id, workOrderOperationTable.workOrderId),
        )
        .where(inArray(workOrderTable.taskId, ids))
    ).map((row) => ({ ...row, recordType: "work_order_operation" })),
    ...(
      await tx
        .select({
          id: serviceJobTable.id,
          workspaceId: serviceJobTable.workspaceId,
        })
        .from(serviceJobTable)
        .where(inArray(serviceJobTable.taskId, ids))
    ).map((row) => ({ ...row, recordType: "service_job" })),
  ];
  const groups = new Map<
    string,
    { ref: Omit<RecordRef, "recordId">; ids: string[] }
  >();
  for (const row of owned) {
    const key = `${row.workspaceId}:${row.recordType}`;
    const group = groups.get(key) ?? {
      ref: { workspaceId: row.workspaceId, recordType: row.recordType },
      ids: [],
    };
    group.ids.push(row.id);
    groups.set(key, group);
  }
  for (const { ref, ids: recordIds } of groups.values()) {
    await removeRecordsData(tx, ref.workspaceId, ref.recordType, recordIds);
  }
}

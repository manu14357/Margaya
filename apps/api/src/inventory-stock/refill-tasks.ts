import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  columnTable,
  projectTable,
  taskItemTable,
  taskTable,
  userTable,
  workspaceUserTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { pdfTranslator } from "../pdf/text";
import { canSeeProject, roleIncludesSql } from "../project/visibility";
import {
  insertTaskInTransaction,
  type PreparedTaskCreate,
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
import { filterAssignableUsers } from "../utils/assert-assignable-user";
import type { PostingContext } from "../utils/posting";

// The tasks stock asks for: "order more" below a minimum, and a kanban card's
// refill. Both are plain tasks of the chosen project with the item linked, so
// the board, notifications and automations treat them like any other.

export type TaskState = {
  id: string;
  open: boolean;
  createdAt: Date;
  closedAt: Date | null;
};

/**
 * What became of these tasks. One in the trash, archived, completed or
 * cancelled is closed; a purged one is missing.
 */
export async function taskStates(
  executor: Executor,
  taskIds: readonly string[],
): Promise<Map<string, TaskState>> {
  const ids = [...new Set(taskIds)];
  if (ids.length === 0) return new Map();
  const rows = await executor
    .select({
      id: taskTable.id,
      createdAt: taskTable.createdAt,
      group: taskGroupSql,
      deletedAt: taskTable.deletedAt,
      archivedAt: taskTable.archivedAt,
      completedAt: taskTable.completedAt,
      updatedAt: taskTable.updatedAt,
      projectDeletedAt: projectTable.deletedAt,
    })
    .from(taskTable)
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .leftJoin(columnTable, taskColumnJoin)
    .where(inArray(taskTable.id, ids));
  return new Map(
    rows.map((row) => {
      const open =
        row.group !== "completed" &&
        row.group !== "cancelled" &&
        !row.deletedAt &&
        !row.archivedAt &&
        !row.projectDeletedAt;
      return [
        row.id,
        {
          id: row.id,
          open,
          createdAt: row.createdAt,
          closedAt: open
            ? null
            : (row.completedAt ??
              row.archivedAt ??
              row.deletedAt ??
              row.updatedAt),
        },
      ];
    }),
  );
}

/** Keys and titles of tasks, for showing a refill. */
export async function taskLabels(taskIds: readonly string[]) {
  const ids = [...new Set(taskIds)];
  if (ids.length === 0) return new Map<string, TaskLabel>();
  const rows = await db
    .select({
      id: taskTable.id,
      number: taskTable.number,
      title: taskTable.title,
      projectId: taskTable.projectId,
      slug: projectTable.slug,
    })
    .from(taskTable)
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(inArray(taskTable.id, ids));
  return new Map<string, TaskLabel>(
    rows.map((row) => [
      row.id,
      {
        id: row.id,
        key: formatTaskKey(row.slug, row.number),
        title: row.title,
        projectId: row.projectId,
      },
    ]),
  );
}
export type TaskLabel = {
  id: string;
  key: string;
  title: string;
  projectId: string;
};

/** The project when it is live and in the workspace; else 400. */
export async function assertTaskProject(
  workspaceId: string,
  projectId: string,
  hidden: readonly string[] = [],
) {
  const [project] = await db
    .select({ id: projectTable.id })
    .from(projectTable)
    .where(
      and(
        eq(projectTable.id, projectId),
        eq(projectTable.workspaceId, workspaceId),
        isNull(projectTable.deletedAt),
      ),
    )
    .limit(1);
  if (!project || hidden.includes(projectId)) {
    throw new HTTPException(400, { message: "Project not found" });
  }
}

/**
 * Who a task nobody asked for is created by: the first candidate still in
 * the workspace who can see the project, else an owner or admin who can.
 * Nobody for a project in the trash, where the task would be lost.
 */
export async function taskCreator(
  workspaceId: string,
  projectId: string,
  candidates: readonly (string | null)[],
): Promise<{ id: string; locale: string | null } | null> {
  const [project] = await db
    .select({ id: projectTable.id })
    .from(projectTable)
    .where(and(eq(projectTable.id, projectId), isNull(projectTable.deletedAt)))
    .limit(1);
  if (!project) return null;
  const managers = await db
    .select({ userId: workspaceUserTable.userId })
    .from(workspaceUserTable)
    .where(
      and(
        eq(workspaceUserTable.workspaceId, workspaceId),
        roleIncludesSql(workspaceUserTable.role, "owner", "admin"),
      ),
    )
    .orderBy(
      sql`case when ${roleIncludesSql(workspaceUserTable.role, "owner")} then 0 else 1 end`,
      workspaceUserTable.joinedAt,
    )
    .limit(20);
  const ids = [
    ...new Set([
      ...candidates.filter((id): id is string => Boolean(id)),
      ...managers.map((row) => row.userId),
    ]),
  ];
  const members = await filterAssignableUsers(ids, workspaceId);
  for (const id of ids) {
    if (!members.has(id) || !(await canSeeProject(id, projectId))) continue;
    const [user] = await db
      .select({ locale: userTable.locale })
      .from(userTable)
      .where(eq(userTable.id, id))
      .limit(1);
    return { id, locale: user?.locale ?? null };
  }
  return null;
}

/** The words of a refill task, in its creator's language. */
export const refillText = (locale: string | null) =>
  pdfTranslator(locale ?? "en-US");

/**
 * Checks and fills in the task before the transaction that writes it. It
 * lands in the project's first column that takes new work, or the backlog.
 */
export async function prepareRefillTask(input: {
  projectId: string;
  creatorId: string;
  title: string;
  description: string;
}): Promise<PreparedTaskCreate> {
  const columns = await landingColumns(db, input.projectId);
  return prepareTaskCreate({
    projectId: input.projectId,
    currentUserId: input.creatorId,
    assigneeIds: [],
    title: input.title.slice(0, 500),
    description: input.description,
    status: entryColumn(columns.filter(openToNewTasks))?.slug ?? PLANNED_STATUS,
  });
}

/** Writes the task with its item; task.created goes out after the commit. */
export async function insertRefillTask(
  { tx, afterCommit }: PostingContext,
  prepared: PreparedTaskCreate,
  item: { workspaceId: string; itemId: string; quantity: string },
): Promise<{ id: string; projectId: string }> {
  const task = await insertTaskInTransaction(tx, prepared);
  await tx.insert(taskItemTable).values({
    taskId: task.id,
    itemId: item.itemId,
    workspaceId: item.workspaceId,
    quantity: item.quantity,
    role: "reference",
    createdBy: prepared.currentUserId,
  });
  afterCommit(() =>
    publishTaskCreated(task, prepared, { source: "inventory" }),
  );
  return { id: task.id, projectId: task.projectId };
}

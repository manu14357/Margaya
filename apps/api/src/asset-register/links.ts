import { and, asc, desc, eq, inArray, notInArray, or, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  columnTable,
  inspectionChecklistTable,
  inspectionRunTable,
  intakeItemTable,
  projectTable,
  registerItemTable,
  taskRegisterItemTable,
  taskTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { withUnreadTasks } from "../project/visibility";
import { assertTaskUnlocked } from "../task-approval/guards";
import { type ItemRow, openTaskCondition } from "./service";
import { MAX_ASSETS_PER_TASK } from "./types";

// Links between tasks and register items. Inspection runs and intake
// requests are tasks, so an asset's history reads them through the same
// links. Every read leaves out tasks in projects the caller can't see.

const linkColumns = {
  id: registerItemTable.id,
  kind: registerItemTable.kind,
  name: registerItemTable.name,
  code: registerItemTable.code,
  status: registerItemTable.status,
  parentId: registerItemTable.parentId,
};

export type LinkedItem = {
  id: string;
  kind: ItemRow["kind"];
  name: string;
  code: string;
  status: ItemRow["status"];
  parentId: string | null;
};

type TaskRef = { id: string; projectId: string; workspaceId: string };

export async function loadTaskRef(taskId: string): Promise<TaskRef | null> {
  const [task] = await db
    .select({
      id: taskTable.id,
      projectId: taskTable.projectId,
      workspaceId: projectTable.workspaceId,
    })
    .from(taskTable)
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(and(eq(taskTable.id, taskId), sql`${taskTable.deletedAt} is null`))
    .limit(1);
  return task ?? null;
}

export async function linkedItemsOf(taskId: string): Promise<LinkedItem[]> {
  return db
    .select(linkColumns)
    .from(taskRegisterItemTable)
    .innerJoin(
      registerItemTable,
      eq(registerItemTable.id, taskRegisterItemTable.registerItemId),
    )
    .where(eq(taskRegisterItemTable.taskId, taskId))
    .orderBy(
      asc(registerItemTable.kind),
      asc(sql`lower(${registerItemTable.name})`),
    );
}

/**
 * Items may link to the task when they are in its workspace and offered in
 * its project (an item limited to other projects is refused).
 */
async function checkLinkable(task: TaskRef, ids: string[]) {
  if (ids.length === 0) return;
  const rows = await db
    .select({
      id: registerItemTable.id,
      workspaceId: registerItemTable.workspaceId,
      projectIds: registerItemTable.projectIds,
    })
    .from(registerItemTable)
    .where(inArray(registerItemTable.id, ids));
  if (
    rows.length !== ids.length ||
    rows.some((row) => row.workspaceId !== task.workspaceId)
  ) {
    throw new HTTPException(400, {
      message: "An asset or location isn't in this workspace",
    });
  }
  if (
    rows.some(
      (row) =>
        (row.projectIds ?? []).length > 0 &&
        !(row.projectIds ?? []).includes(task.projectId),
    )
  ) {
    throw new HTTPException(400, {
      message: "An asset or location isn't offered in this project",
    });
  }
}

/**
 * Checks an asset picked for an inspection run on the task: in its
 * workspace and offered in its project. null clears it. Setting, changing
 * or clearing it needs asset:update (`canUpdate`), as linking an asset to
 * the task does; leaving it as it is (`current`) needs nothing, and neither
 * does naming one the task links already: whoever records the inspection of
 * a machine's task may say which machine it was.
 */
export async function checkRunAsset(
  task: TaskRef,
  assetId: string | null | undefined,
  {
    canUpdate,
    current = null,
  }: { canUpdate: boolean; current?: string | null },
) {
  if (assetId === undefined || (assetId || null) === current) return;
  if (!canUpdate) {
    const linked = assetId ? await linkedItemsOf(task.id) : [];
    if (!linked.some((item) => item.id === assetId)) {
      throw new HTTPException(403, {
        message:
          "Only an asset linked to the task can be named without the right to edit assets",
      });
    }
  }
  if (assetId) await checkLinkable(task, [assetId]);
}

/** Replaces the task's links with `ids`; returns what was added and removed. */
export async function setTaskItems(
  task: TaskRef,
  ids: string[],
  userId: string | null,
) {
  const wanted = [...new Set(ids)];
  if (wanted.length > MAX_ASSETS_PER_TASK) {
    throw new HTTPException(400, {
      message: `Link at most ${MAX_ASSETS_PER_TASK} assets and locations to a task`,
    });
  }
  await assertTaskUnlocked(task.id);
  const current = (await linkedItemsOf(task.id)).map((item) => item.id);
  const added = wanted.filter((id) => !current.includes(id));
  const removed = current.filter((id) => !wanted.includes(id));
  await checkLinkable(task, added);
  if (added.length === 0 && removed.length === 0) {
    return { items: await linkedItemsOf(task.id), added, removed };
  }
  await db.transaction(async (tx) => {
    if (removed.length > 0) {
      await tx
        .delete(taskRegisterItemTable)
        .where(
          and(
            eq(taskRegisterItemTable.taskId, task.id),
            inArray(taskRegisterItemTable.registerItemId, removed),
          ),
        );
    }
    if (added.length > 0) {
      await tx
        .insert(taskRegisterItemTable)
        .values(
          added.map((registerItemId) => ({
            taskId: task.id,
            registerItemId,
            createdBy: userId,
          })),
        )
        .onConflictDoNothing();
    }
  });
  const items = await linkedItemsOf(task.id);
  await publishTaskItemsChange(task, userId, added, removed);
  return { items, added, removed };
}

async function publishTaskItemsChange(
  task: TaskRef,
  userId: string | null,
  added: string[],
  removed: string[],
) {
  const ids = [...added, ...removed];
  const named = ids.length
    ? await db
        .select({
          id: registerItemTable.id,
          name: registerItemTable.name,
          code: registerItemTable.code,
          kind: registerItemTable.kind,
        })
        .from(registerItemTable)
        .where(inArray(registerItemTable.id, ids))
    : [];
  const byId = new Map(named.map((row) => [row.id, row]));
  const snapshot = (list: string[]) =>
    list.flatMap((id) => {
      const row = byId.get(id);
      return row ? [row] : [];
    });
  await publishEvent("task.assets_changed", {
    taskId: task.id,
    projectId: task.projectId,
    workspaceId: task.workspaceId,
    userId,
    added: snapshot(added),
    removed: snapshot(removed),
  });
}

/** Links one item to a task without touching its other links. */
export async function linkItemToTask(
  task: TaskRef,
  itemId: string,
  userId: string | null,
) {
  const current = (await linkedItemsOf(task.id)).map((item) => item.id);
  if (current.includes(itemId)) return;
  await setTaskItems(task, [...current, itemId], userId);
}

function hiddenCondition(hidden: readonly string[]) {
  return hidden.length > 0
    ? notInArray(taskTable.projectId, [...hidden])
    : undefined;
}

export const HISTORY_LIMIT = 200;

function taskKey(slug: string, number: number | null) {
  return `${slug.toUpperCase()}-${number ?? 0}`;
}

/**
 * What the asset page shows: linked tasks (open first), inspection runs and
 * intake requests, all from projects the caller can see.
 */
export async function itemHistory(
  item: ItemRow,
  hiddenProjectIds: readonly string[],
  options: { includeRequests: boolean },
) {
  const base = and(
    eq(taskRegisterItemTable.registerItemId, item.id),
    sql`${taskTable.deletedAt} is null`,
    eq(projectTable.workspaceId, item.workspaceId),
    sql`${projectTable.deletedAt} is null`,
    hiddenCondition(hiddenProjectIds),
  );
  const unread = hiddenCondition(await withUnreadTasks(hiddenProjectIds));

  const taskRows = await db
    .select({
      id: taskTable.id,
      title: taskTable.title,
      number: taskTable.number,
      projectId: taskTable.projectId,
      projectName: projectTable.name,
      projectSlug: projectTable.slug,
      status: taskTable.status,
      columnName: columnTable.name,
      priority: taskTable.priority,
      dueDate: taskTable.dueDate,
      completedAt: taskTable.completedAt,
      createdAt: taskTable.createdAt,
      archivedAt: taskTable.archivedAt,
      open: sql<boolean>`(${openTaskCondition()})`,
      closed: sql<boolean>`coalesce(${columnTable.isFinal}, false)`,
      triage: sql<boolean>`coalesce(${columnTable.group}, '') = 'triage'`,
    })
    .from(taskRegisterItemTable)
    .innerJoin(taskTable, eq(taskTable.id, taskRegisterItemTable.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .leftJoin(columnTable, eq(columnTable.id, taskTable.columnId))
    .where(and(base, unread))
    .orderBy(
      desc(sql`(${openTaskCondition()})`),
      desc(taskTable.createdAt),
      asc(taskTable.id),
    )
    .limit(HISTORY_LIMIT);

  const tasks = taskRows
    .filter((row) => !row.triage)
    .map((row) => ({
      id: row.id,
      key: taskKey(row.projectSlug, row.number),
      title: row.title,
      projectId: row.projectId,
      projectName: row.projectName,
      status: row.status,
      columnName: row.columnName ?? null,
      priority: row.priority,
      dueDate: row.dueDate ?? null,
      completedAt: row.completedAt ?? null,
      createdAt: row.createdAt,
      archived: row.archivedAt !== null,
      state: row.open ? ("open" as const) : ("done" as const),
    }));

  const runs = await db
    .select({
      id: inspectionRunTable.id,
      taskId: inspectionRunTable.taskId,
      projectId: inspectionRunTable.projectId,
      checklistName: inspectionChecklistTable.name,
      status: inspectionRunTable.status,
      outcome: inspectionRunTable.outcome,
      score: inspectionRunTable.score,
      failedCount: inspectionRunTable.failedCount,
      completedAt: inspectionRunTable.completedAt,
      createdAt: inspectionRunTable.createdAt,
      taskTitle: taskTable.title,
      taskNumber: taskTable.number,
      projectSlug: projectTable.slug,
    })
    .from(inspectionRunTable)
    .innerJoin(taskTable, eq(taskTable.id, inspectionRunTable.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .innerJoin(
      inspectionChecklistTable,
      eq(inspectionChecklistTable.id, inspectionRunTable.checklistId),
    )
    .where(
      and(
        // Runs of this asset, and runs on tasks linked to it.
        or(
          eq(inspectionRunTable.assetId, item.id),
          sql`exists (select 1 from ${taskRegisterItemTable} where ${taskRegisterItemTable.taskId} = ${inspectionRunTable.taskId} and ${taskRegisterItemTable.registerItemId} = ${item.id})`,
        ),
        sql`${taskTable.deletedAt} is null`,
        eq(projectTable.workspaceId, item.workspaceId),
        sql`${projectTable.deletedAt} is null`,
        unread,
      ),
    )
    .orderBy(
      desc(
        sql`coalesce(${inspectionRunTable.completedAt}, ${inspectionRunTable.createdAt})`,
      ),
      asc(inspectionRunTable.id),
    )
    .limit(HISTORY_LIMIT);

  const inspections = runs.map((run) => ({
    id: run.id,
    taskId: run.taskId,
    taskKey: taskKey(run.projectSlug, run.taskNumber),
    taskTitle: run.taskTitle,
    projectId: run.projectId,
    checklistName: run.checklistName,
    status: run.status,
    outcome: run.outcome ?? null,
    score: run.score ?? null,
    failedCount: run.failedCount,
    completedAt: run.completedAt ?? null,
    createdAt: run.createdAt,
  }));

  const requests = options.includeRequests
    ? (
        await db
          .select({
            id: intakeItemTable.id,
            taskId: intakeItemTable.taskId,
            projectId: intakeItemTable.projectId,
            title: taskTable.title,
            status: intakeItemTable.status,
            source: intakeItemTable.source,
            createdAt: intakeItemTable.createdAt,
          })
          .from(taskRegisterItemTable)
          .innerJoin(
            intakeItemTable,
            eq(intakeItemTable.taskId, taskRegisterItemTable.taskId),
          )
          .innerJoin(taskTable, eq(taskTable.id, intakeItemTable.taskId))
          .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
          .where(base)
          .orderBy(desc(intakeItemTable.createdAt), asc(intakeItemTable.id))
          .limit(HISTORY_LIMIT)
      ).map((row) => ({ ...row }))
    : [];

  return {
    tasks,
    inspections,
    requests,
    openTaskCount: tasks.filter((task) => task.state === "open").length,
  };
}

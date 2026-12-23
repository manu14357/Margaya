import { decimalPlaces, roundDecimal } from "@margaya/apps";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  itemTable,
  projectTable,
  taskItemTable,
  taskTable,
  unitTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { recordEvent } from "../record-event";
import { formatTaskKey } from "../task-activity/task-snapshot";
import { assertTaskUnlocked } from "../task-approval/guards";
import {
  acknowledgementChanges,
  assertPreflight,
  type PostingProblem,
} from "../utils/posting";
import type { ItemRow } from "./items";
import { supersessionProblems } from "./supersession";
import {
  ITEM_RECORD_TYPE,
  MAX_ITEMS_PER_TASK,
  type TaskItemRole,
} from "./types";

// Items on a task: what it produces (output), uses (material) or only
// mentions (reference), each with an optional quantity in a unit. The
// links live in task_item; the task and board paths never read it.
//
// The link guard (shared with change requests):
// - blocks an item of another workspace, an inactive item, and a part a
//   change request drafted that is not released yet;
// - warns for an obsolete revision, a draft revision of a number that has
//   a released one, and a superseded item.
// Only items being added are checked; links already there stay.

export type TaskRef = {
  id: string;
  projectId: string;
  workspaceId: string;
  /** For record history: "PRJ-12" and the title, as other app records show it. */
  key?: string;
  title?: string;
};

export type TaskItemInput = {
  itemId: string;
  quantity?: string | number | null;
  unitId?: string | null;
  role?: TaskItemRole;
};

const linkUnit = alias(unitTable, "task_item_unit");
const itemUnit = alias(unitTable, "task_item_item_unit");

export async function loadTaskRef(taskId: string): Promise<TaskRef | null> {
  const [task] = await db
    .select({
      id: taskTable.id,
      projectId: taskTable.projectId,
      workspaceId: projectTable.workspaceId,
      slug: projectTable.slug,
      number: taskTable.number,
      title: taskTable.title,
    })
    .from(taskTable)
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(and(eq(taskTable.id, taskId), sql`${taskTable.deletedAt} is null`))
    .limit(1);
  if (!task) return null;
  return {
    id: task.id,
    projectId: task.projectId,
    workspaceId: task.workspaceId,
    key: formatTaskKey(task.slug, task.number),
    title: task.title,
  };
}

export async function taskItemsOf(taskId: string) {
  const rows = await db
    .select({
      itemId: itemTable.id,
      number: itemTable.number,
      revision: itemTable.revision,
      name: itemTable.name,
      kind: itemTable.kind,
      revisionStatus: itemTable.revisionStatus,
      active: itemTable.active,
      quantity: taskItemTable.quantity,
      role: taskItemTable.role,
      position: taskItemTable.position,
      unitId: linkUnit.id,
      unitCode: linkUnit.code,
      itemUnitId: itemUnit.id,
      itemUnitCode: itemUnit.code,
    })
    .from(taskItemTable)
    .innerJoin(itemTable, eq(itemTable.id, taskItemTable.itemId))
    .innerJoin(itemUnit, eq(itemUnit.id, itemTable.unitId))
    .leftJoin(linkUnit, eq(linkUnit.id, taskItemTable.unitId))
    .where(eq(taskItemTable.taskId, taskId))
    .orderBy(asc(taskItemTable.position), asc(sql`lower(${itemTable.number})`));
  return rows.map((row) => ({
    item: {
      id: row.itemId,
      number: row.number,
      revision: row.revision,
      name: row.name,
      kind: row.kind,
      revisionStatus: row.revisionStatus,
      active: row.active,
    },
    quantity: quantityText(row.quantity),
    unit: row.unitId
      ? { id: row.unitId, code: row.unitCode ?? "" }
      : { id: row.itemUnitId, code: row.itemUnitCode },
    role: row.role,
  }));
}

/**
 * The guard for linking items to normal work. Returns block and warn
 * problems; the caller answers them with warn-and-acknowledge. Exported for
 * change requests and the method editor.
 */
export async function linkProblems(
  workspaceId: string,
  items: readonly ItemRow[],
): Promise<PostingProblem[]> {
  const problems: PostingProblem[] = [];
  for (const item of items) {
    const label = item.revision
      ? `${item.number} rev ${item.revision}`
      : item.number;
    const target = { type: ITEM_RECORD_TYPE, id: item.id };
    if (item.workspaceId !== workspaceId) {
      throw new HTTPException(400, {
        message: "An item isn't in this workspace",
      });
    }
    if (item.createdByChangeId && item.revisionStatus === "draft") {
      problems.push({
        code: "item_unreleased_new",
        severity: "block",
        message: `${label} comes from a change request that is not released yet.`,
        values: { number: item.number, revision: item.revision },
        target,
      });
      continue;
    }
    if (!item.active) {
      problems.push({
        code: "item_inactive",
        severity: "block",
        message: `${label} is inactive and can't be used on new work.`,
        values: { number: item.number, revision: item.revision },
        target,
      });
      continue;
    }
    if (item.revisionStatus === "obsolete") {
      problems.push({
        code: "item_obsolete",
        severity: "warn",
        message: `${label} is obsolete.`,
        values: { number: item.number, revision: item.revision },
        target,
      });
    } else if (item.revisionStatus === "draft" && !item.isCurrentRevision) {
      problems.push({
        code: "item_draft_revision",
        severity: "warn",
        message: `${label} is a draft revision that is not released yet.`,
        values: { number: item.number, revision: item.revision },
        target,
      });
    }
  }
  problems.push(
    ...(await supersessionProblems(
      workspaceId,
      items.map((item) => item.id),
    )),
  );
  return problems;
}

/** numeric(18, 6) reads back as "2.000000"; answer "2" (the shared rule). */
function quantityText(value: string | null): string | null {
  return value === null ? null : roundDecimal(value, 6);
}

function cleanQuantity(raw: string | number | null | undefined): string | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const text = String(raw).trim();
  if (!/^\d{1,12}(\.\d{1,6})?$/.test(text) || Number(text) <= 0) {
    throw new HTTPException(400, {
      message: "quantity: a number above zero with at most 6 decimals",
    });
  }
  return roundDecimal(text, 6);
}

/**
 * Replaces the task's item links with `wanted` (order kept as positions).
 * New links run the guard; quantities must fit their unit's decimals.
 */
export async function setTaskItems(input: {
  task: TaskRef;
  userId: string;
  items: TaskItemInput[];
  acknowledgedWarnings?: string[];
}) {
  const seen = new Set<string>();
  const wanted = input.items.filter((entry) => {
    if (seen.has(entry.itemId)) return false;
    seen.add(entry.itemId);
    return true;
  });
  if (wanted.length > MAX_ITEMS_PER_TASK) {
    throw new HTTPException(400, {
      message: `Link at most ${MAX_ITEMS_PER_TASK} items to a task`,
    });
  }
  await assertTaskUnlocked(input.task.id);
  const result = await db.transaction(async (tx) => {
    const current = await tx
      .select()
      .from(taskItemTable)
      .where(eq(taskItemTable.taskId, input.task.id))
      .for("update");
    const currentIds = new Set(current.map((row) => row.itemId));
    const ids = wanted.map((entry) => entry.itemId);
    const items = ids.length
      ? await tx
          .select()
          .from(itemTable)
          .where(
            and(
              eq(itemTable.workspaceId, input.task.workspaceId),
              inArray(itemTable.id, ids),
            ),
          )
      : [];
    if (items.length !== ids.length) {
      throw new HTTPException(400, {
        message: "An item isn't in this workspace",
      });
    }
    const byId = new Map(items.map((item) => [item.id, item]));
    const added = items.filter((item) => !currentIds.has(item.id));
    const { acknowledged } = assertPreflight(
      await linkProblems(input.task.workspaceId, added),
      input.acknowledgedWarnings,
    );

    // Units: the link's unit or the item's; quantities fit its decimals.
    const unitIds = [
      ...new Set(
        wanted.map(
          (entry) => entry.unitId ?? byId.get(entry.itemId)?.unitId ?? "",
        ),
      ),
    ].filter(Boolean);
    const units = unitIds.length
      ? await tx
          .select()
          .from(unitTable)
          .where(
            and(
              eq(unitTable.workspaceId, input.task.workspaceId),
              inArray(unitTable.id, unitIds),
            ),
          )
      : [];
    const unitById = new Map(units.map((unit) => [unit.id, unit]));
    const rows = wanted.map((entry, position) => {
      const item = byId.get(entry.itemId);
      if (!item) throw new HTTPException(400, { message: "Unknown item" });
      const unitId = entry.unitId ?? item.unitId;
      const unit = unitById.get(unitId);
      if (!unit) {
        throw new HTTPException(400, {
          message: "unitId: not in this workspace",
        });
      }
      const quantity = cleanQuantity(entry.quantity);
      if (quantity && decimalPlaces(quantity) > unit.decimals) {
        throw new HTTPException(400, {
          message: `A quantity in ${unit.code} has at most ${unit.decimals} decimal places`,
        });
      }
      return {
        taskId: input.task.id,
        itemId: item.id,
        workspaceId: input.task.workspaceId,
        quantity,
        unitId: unitId === item.unitId ? null : unitId,
        role: entry.role ?? "material",
        position,
        createdBy: input.userId,
      };
    });

    const removed = current.filter((row) => !seen.has(row.itemId));
    const before = new Map(current.map((row) => [row.itemId, row]));
    const changedRows = rows.filter((row) => {
      const old = before.get(row.itemId);
      return (
        !old ||
        quantityText(old.quantity) !== row.quantity ||
        old.unitId !== row.unitId ||
        old.role !== row.role ||
        old.position !== row.position
      );
    });
    if (removed.length === 0 && changedRows.length === 0) {
      return { addedIds: [], removedIds: [], changed: false };
    }
    await tx
      .delete(taskItemTable)
      .where(eq(taskItemTable.taskId, input.task.id));
    if (rows.length > 0) {
      await tx.insert(taskItemTable).values(
        rows.map((row) => ({
          ...row,
          createdBy: before.get(row.itemId)?.createdBy ?? row.createdBy,
          createdAt: before.get(row.itemId)?.createdAt ?? new Date(),
        })),
      );
    }
    for (const item of added) {
      await recordEvent(tx, {
        workspaceId: input.task.workspaceId,
        recordType: ITEM_RECORD_TYPE,
        recordId: item.id,
        action: "task_linked",
        actorId: input.userId,
        changes: {
          task: {
            id: input.task.id,
            key: input.task.key ?? input.task.id,
            title: input.task.title ?? "",
          },
        },
      });
    }
    for (const row of removed) {
      await recordEvent(tx, {
        workspaceId: input.task.workspaceId,
        recordType: ITEM_RECORD_TYPE,
        recordId: row.itemId,
        action: "task_unlinked",
        actorId: input.userId,
        changes: {
          task: {
            id: input.task.id,
            key: input.task.key ?? input.task.id,
            title: input.task.title ?? "",
          },
        },
      });
    }
    if (acknowledged.length > 0) {
      for (const problem of acknowledged) {
        if (!problem.target) continue;
        await recordEvent(tx, {
          workspaceId: input.task.workspaceId,
          recordType: ITEM_RECORD_TYPE,
          recordId: problem.target.id,
          action: "warnings_acknowledged",
          actorId: input.userId,
          changes: {
            ...acknowledgementChanges([problem]),
            taskId: input.task.id,
          },
        });
      }
    }
    return {
      addedIds: added.map((item) => item.id),
      removedIds: removed.map((row) => row.itemId),
      changed: true,
    };
  });
  if (result.changed) {
    await publishEvent("item.task_items_changed", {
      workspaceId: input.task.workspaceId,
      projectId: input.task.projectId,
      taskId: input.task.id,
      added: result.addedIds,
      removed: result.removedIds,
      userId: input.userId,
    });
  }
  return taskItemsOf(input.task.id);
}

/** Tasks linked to an item, leaving out projects hidden from the caller. */
export async function itemTasks(
  item: Pick<ItemRow, "id" | "workspaceId">,
  hiddenProjectIds: readonly string[],
) {
  const rows = await db
    .select({
      taskId: taskTable.id,
      title: taskTable.title,
      number: taskTable.number,
      projectId: projectTable.id,
      projectName: projectTable.name,
      projectSlug: projectTable.slug,
      quantity: taskItemTable.quantity,
      role: taskItemTable.role,
      createdAt: taskItemTable.createdAt,
    })
    .from(taskItemTable)
    .innerJoin(taskTable, eq(taskTable.id, taskItemTable.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(
      and(
        eq(taskItemTable.itemId, item.id),
        eq(projectTable.workspaceId, item.workspaceId),
        sql`${taskTable.deletedAt} is null`,
      ),
    )
    .orderBy(sql`${taskItemTable.createdAt} desc`)
    .limit(200);
  const hidden = new Set(hiddenProjectIds);
  return rows
    .filter((row) => !hidden.has(row.projectId))
    .map((row) => ({
      task: {
        id: row.taskId,
        title: row.title,
        key: formatTaskKey(row.projectSlug, row.number),
      },
      project: { id: row.projectId, name: row.projectName },
      quantity: quantityText(row.quantity),
      role: row.role,
    }));
}

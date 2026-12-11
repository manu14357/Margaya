import { eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  type InventoryCountScope,
  inventoryCountTable,
} from "../database/schema";
import { publishEvent } from "../events";
import {
  recordEvent,
  removeRecordData,
  takeNextNumber,
} from "../inventory/platform";
import {
  COUNT_SEQUENCE_KEY,
  INVENTORY_CHANGED_EVENT,
  STOCK_COUNT_RECORD_TYPE,
} from "../inventory/types";
import { diffFields } from "../record-event/service";
import { loadWorkspaceTask, TASK_NOT_FOUND } from "../record-link/service";
import type { Transaction } from "../utils/posting";
import { loadCount } from "./queries";
import { checkedScope, checkedSite } from "./scope";
import { COUNT_NOT_FOUND } from "./types";

// Creating, editing and deleting a count. What it covers can change only
// before the freeze; its name, notes and task always.

/** The count under its row lock: every change of it starts here. */
export async function lockCount(
  tx: Transaction,
  workspaceId: string,
  countId: string,
) {
  const [row] = await tx
    .select()
    .from(inventoryCountTable)
    .where(eq(inventoryCountTable.id, countId))
    .for("update");
  if (!row || row.workspaceId !== workspaceId) {
    throw new HTTPException(404, { message: COUNT_NOT_FOUND });
  }
  return row;
}

async function assertTask(
  workspaceId: string,
  taskId: string | null | undefined,
  hiddenProjects: readonly string[],
) {
  if (!taskId) return;
  const task = await loadWorkspaceTask(db, workspaceId, taskId);
  if (!task || hiddenProjects.includes(task.projectId)) {
    throw new HTTPException(400, { message: TASK_NOT_FOUND });
  }
}

const announce = (workspaceId: string) =>
  publishEvent(INVENTORY_CHANGED_EVENT, { workspaceId });

export async function createCount(input: {
  workspaceId: string;
  userId: string;
  hiddenProjects: readonly string[];
  name?: string | null;
  siteId: string;
  scope?: Partial<InventoryCountScope>;
  blind?: boolean;
  notes?: string | null;
  taskId?: string | null;
}): Promise<string> {
  const { workspaceId } = input;
  await checkedSite(db, workspaceId, input.siteId);
  const scope = await checkedScope(db, workspaceId, input.siteId, input.scope);
  await assertTask(workspaceId, input.taskId, input.hiddenProjects);
  const id = await db.transaction(async (tx) => {
    const number = await takeNextNumber(tx, {
      workspaceId,
      sequenceKey: COUNT_SEQUENCE_KEY,
    });
    const [row] = await tx
      .insert(inventoryCountTable)
      .values({
        workspaceId,
        number,
        name: input.name || null,
        siteId: input.siteId,
        scope,
        blind: input.blind ?? true,
        notes: input.notes || null,
        taskId: input.taskId ?? null,
        createdBy: input.userId,
      })
      .returning({ id: inventoryCountTable.id });
    if (!row) throw new HTTPException(500, { message: "Count not saved" });
    await recordEvent(tx, {
      workspaceId,
      recordType: STOCK_COUNT_RECORD_TYPE,
      recordId: row.id,
      action: "created",
      actorId: input.userId,
      changes: { number },
    });
    return row.id;
  });
  await announce(workspaceId);
  return id;
}

export async function updateCount(input: {
  workspaceId: string;
  countId: string;
  userId: string;
  hiddenProjects: readonly string[];
  patch: {
    name?: string | null;
    notes?: string | null;
    taskId?: string | null;
    siteId?: string;
    scope?: Partial<InventoryCountScope>;
    blind?: boolean;
  };
}) {
  const { workspaceId, countId, patch } = input;
  await assertTask(workspaceId, patch.taskId, input.hiddenProjects);
  await db.transaction(async (tx) => {
    const row = await lockCount(tx, workspaceId, countId);
    const reshapes =
      patch.siteId !== undefined ||
      patch.scope !== undefined ||
      patch.blind !== undefined;
    if (reshapes && row.status !== "draft") {
      throw new HTTPException(409, {
        message:
          "What a count covers can't change once it has started. Cancel it and make a new one.",
      });
    }
    const siteId = patch.siteId ?? row.siteId;
    if (patch.siteId !== undefined) {
      await checkedSite(tx, workspaceId, siteId);
    }
    const next = {
      name: patch.name === undefined ? row.name : patch.name || null,
      notes: patch.notes === undefined ? row.notes : patch.notes || null,
      taskId: patch.taskId === undefined ? row.taskId : patch.taskId,
      siteId,
      blind: patch.blind ?? row.blind,
      scope:
        patch.scope !== undefined || patch.siteId !== undefined
          ? await checkedScope(tx, workspaceId, siteId, {
              ...row.scope,
              ...patch.scope,
            })
          : row.scope,
    };
    await tx
      .update(inventoryCountTable)
      .set(next)
      .where(eq(inventoryCountTable.id, countId));
    const changed = Object.keys(
      diffFields(row, next, [
        "name",
        "notes",
        "taskId",
        "siteId",
        "blind",
        "scope",
      ]),
    );
    if (changed.length > 0) {
      await recordEvent(tx, {
        workspaceId,
        recordType: STOCK_COUNT_RECORD_TYPE,
        recordId: countId,
        action: "updated",
        actorId: input.userId,
        changes: diffFields(row, next, ["name", "notes", "blind"]),
      });
    }
  });
  await announce(workspaceId);
}

/** Drafts only: a started count is cancelled and kept. */
export async function deleteCount(input: {
  workspaceId: string;
  countId: string;
}) {
  await db.transaction(async (tx) => {
    const row = await lockCount(tx, input.workspaceId, input.countId);
    if (row.status !== "draft") {
      throw new HTTPException(409, {
        message:
          "Only a draft can be deleted. Cancel a count that has started.",
      });
    }
    await tx
      .delete(inventoryCountTable)
      .where(eq(inventoryCountTable.id, input.countId));
    await removeRecordData(tx, {
      workspaceId: input.workspaceId,
      recordType: STOCK_COUNT_RECORD_TYPE,
      recordId: input.countId,
    });
  });
  await announce(input.workspaceId);
}

/** 404 unless the count is the workspace's. */
export const assertCount = (workspaceId: string, countId: string) =>
  loadCount(db, workspaceId, countId);

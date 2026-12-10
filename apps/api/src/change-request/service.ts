import { and, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { changeRequestTable, columnTable } from "../database/schema";
import type { TaskCreateProbe } from "../inspection/follow-up";
import type { z } from "../openapi";
import type { AppLocale } from "../project-template/text";
import { archivedTaskLanding } from "../task/archive";
import {
  insertTaskInTransaction,
  prepareTaskCreate,
  publishTaskCreated,
} from "../task/controllers/create-task";
import deleteTask from "../task/controllers/delete-task";
import { ensureStandardUnits } from "../unit/service";
import {
  addItemInTx,
  announceSideEffects,
  deleteDraftMethodsOf,
  discardDrafts,
  emptySideEffects,
  itemsOfChange,
} from "./affected-items";
import { assertCategory } from "./categories";
import { eventBase, lockChangeRequest, publishChangeEvent } from "./core";
import {
  nextChangeRequestNumber,
  removeChangeRequestPlatformData,
  writeHistory,
} from "./platform";
import { ensureEngineeringProject } from "./project";
import type {
  createChangeRequestBody,
  updateChangeRequestBody,
} from "./schema";
import { isDeletable, isWorkflowEditable } from "./stages";
import { STAGE_COLUMN_SLUGS } from "./types";

// Creating, editing and deleting a change request. A change request is a
// task in the workspace's Engineering changes project plus a
// change_request row (number, stage, category, reason) and its affected
// items. The task and the row are written in one transaction.

export const NO_PROJECT_ACCESS =
  "You can't add tasks to the Engineering changes project. Ask an admin for access.";
export const NOT_DELETABLE =
  "Only a change request in draft or cancelled can be deleted. Cancel it first.";
export const NOT_EDITABLE = "A released change request can't change";

type CreateBody = z.infer<typeof createChangeRequestBody>;
type UpdateBody = z.infer<typeof updateChangeRequestBody>;

/** The column a new change request's task starts in. */
async function draftStatus(projectId: string) {
  const slug = STAGE_COLUMN_SLUGS.draft;
  if (slug) {
    const [column] = await db
      .select({ slug: columnTable.slug })
      .from(columnTable)
      .where(
        and(eq(columnTable.projectId, projectId), eq(columnTable.slug, slug)),
      )
      .limit(1);
    if (column) return column.slug;
  }
  return (await archivedTaskLanding(db, projectId, "entry")).status;
}

export async function createChangeRequest(input: {
  workspaceId: string;
  userId: string;
  locale: AppLocale;
  canCreateLabels: boolean;
  probe: TaskCreateProbe;
  body: CreateBody;
}) {
  const { workspaceId, userId, body } = input;
  if (body.categoryId) await assertCategory(workspaceId, body.categoryId);
  const projectId = await ensureEngineeringProject({
    workspaceId,
    userId,
    locale: input.locale,
    canCreateLabels: input.canCreateLabels,
  });
  if ((await input.probe(projectId)) !== "ok") {
    throw new HTTPException(403, { message: NO_PROJECT_ACCESS });
  }
  const prepared = await prepareTaskCreate({
    projectId,
    currentUserId: userId,
    title: body.title,
    status: await draftStatus(projectId),
    description: body.description ?? "",
    assigneeIds: body.assigneeIds,
    dueDate: body.dueDate
      ? new Date(`${body.dueDate}T00:00:00.000Z`)
      : undefined,
  });
  const effects = emptySideEffects();
  // A new part needs a unit, and a new workspace has none until first use.
  await ensureStandardUnits(input.workspaceId);
  const { task, changeRequest } = await db.transaction(async (tx) => {
    const task = await insertTaskInTransaction(tx, prepared);
    const number = await nextChangeRequestNumber(tx, workspaceId);
    const [changeRequest] = await tx
      .insert(changeRequestTable)
      .values({
        workspaceId,
        taskId: task.id,
        number,
        stage: "draft",
        categoryId: body.categoryId ?? null,
        reason: body.reason ?? null,
        createdBy: userId,
      })
      .returning();
    if (!changeRequest) throw new Error("The change request was not saved");
    await writeHistory(tx, {
      workspaceId,
      changeRequestId: changeRequest.id,
      action: "created",
      actorId: userId,
      changes: { number, taskId: task.id },
    });
    for (const item of body.items ?? []) {
      await addItemInTx(tx, {
        cr: changeRequest,
        actorId: userId,
        body: { changeType: item.changeType, itemId: item.itemId },
        effects,
      });
    }
    return { task, changeRequest };
  });
  await publishTaskCreated(task, prepared);
  await announceSideEffects(effects, userId);
  await publishChangeEvent(
    "change_request.created",
    {
      workspaceId,
      changeRequestId: changeRequest.id,
      number: changeRequest.number,
      taskId: task.id,
      projectId,
      userId,
    },
    { stage: changeRequest.stage, itemCount: body.items?.length ?? 0 },
  );
  return changeRequest;
}

export async function updateChangeRequest(input: {
  changeRequestId: string;
  userId: string;
  body: UpdateBody;
}) {
  const { body } = input;
  const changed = await db.transaction(async (tx) => {
    const cr = await lockChangeRequest(tx, input.changeRequestId);
    if (!isWorkflowEditable(cr.stage)) {
      throw new HTTPException(409, { message: NOT_EDITABLE });
    }
    const fields: string[] = [];
    const patch: Partial<typeof changeRequestTable.$inferInsert> = {};
    if (body.categoryId !== undefined && body.categoryId !== cr.categoryId) {
      if (body.categoryId)
        await assertCategory(cr.workspaceId, body.categoryId);
      patch.categoryId = body.categoryId;
      fields.push("categoryId");
    }
    if (body.reason !== undefined && body.reason !== cr.reason) {
      // The reason is part of what reviewers approve: frozen in review.
      if (cr.stage !== "draft") {
        throw new HTTPException(409, {
          message:
            "The reason is frozen while the change request is in review or approved. Send it back to draft to change it.",
        });
      }
      patch.reason = body.reason;
      fields.push("reason");
    }
    if (fields.length === 0) return [];
    await tx
      .update(changeRequestTable)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(changeRequestTable.id, cr.id));
    await writeHistory(tx, {
      workspaceId: cr.workspaceId,
      changeRequestId: cr.id,
      action: "updated",
      actorId: input.userId,
      changes: {
        ...(patch.categoryId !== undefined
          ? { categoryId: { from: cr.categoryId, to: patch.categoryId } }
          : {}),
        ...(patch.reason !== undefined ? { fields: ["reason"] } : {}),
      },
    });
    return fields;
  });
  if (changed.length > 0) {
    const base = await eventBase(input.changeRequestId, input.userId);
    if (base) {
      await publishChangeEvent("change_request.updated", base, {
        changed,
      });
    }
  }
}

/**
 * Deletes a change request in draft or cancelled: its drafts, the items it
 * minted, its record data and the row. The task goes to the trash unless
 * `keepTask`, which leaves it as a plain task.
 */
export async function deleteChangeRequest(input: {
  changeRequestId: string;
  userId: string;
  keepTask: boolean;
}) {
  const base = await eventBase(input.changeRequestId, input.userId);
  const effects = emptySideEffects();
  const cr = await db.transaction(async (tx) => {
    const cr = await lockChangeRequest(tx, input.changeRequestId);
    if (!isDeletable(cr.stage)) {
      throw new HTTPException(409, { message: NOT_DELETABLE });
    }
    const rows = await itemsOfChange(tx, cr.id);
    await deleteDraftMethodsOf(tx, cr.id);
    for (const row of rows) {
      await discardDrafts(tx, {
        changeRequestId: cr.id,
        row,
        actorId: input.userId,
        effects,
      });
    }
    await removeChangeRequestPlatformData(tx, {
      workspaceId: cr.workspaceId,
      changeRequestId: cr.id,
    });
    await tx.delete(changeRequestTable).where(eq(changeRequestTable.id, cr.id));
    return cr;
  });
  await announceSideEffects(effects, input.userId);
  if (base) await publishChangeEvent("change_request.deleted", base);
  if (!input.keepTask) {
    try {
      await deleteTask(cr.taskId, input.userId);
    } catch (error) {
      // A locked task stays; the change request is gone either way.
      console.warn(
        "Change request deleted; its task stayed",
        error instanceof Error ? error.message : error,
      );
    }
  }
  return { id: cr.id, deleted: true as const, taskId: cr.taskId };
}

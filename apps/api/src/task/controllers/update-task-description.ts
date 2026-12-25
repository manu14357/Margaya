import { and, eq, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { type AiAssistInput, nextAiProvenance } from "../../ai/provenance";
import db from "../../database";
import { taskTable } from "../../database/schema";
import { publishEvent } from "../../events";
import { syncMentions } from "../../mention/sync";
import { deleteOrphanedAssets } from "../../storage/cleanup-assets";
import { assertTaskUnlocked } from "../../task-approval/guards";
import { descriptionConflict } from "../../task-description-version/conflict";
import { recordDescriptionVersion } from "../../task-description-version/track";
import { withAssigneeIds } from "../assignees";

async function updateTaskDescription({
  id,
  description,
  basedOn,
  currentUserId,
  forceNewVersion = false,
  ai,
}: {
  id: string;
  description: string;
  /** The text the edit started from; a 409 when the stored one differs. */
  basedOn?: string;
  currentUserId: string;
  /** The request's workspace and its AI claim, for the AI content label. */
  ai?: { workspaceId?: string; assist?: AiAssistInput };
  /** A restore, or text put over someone's: always a new history version. */
  forceNewVersion?: boolean;
}) {
  // Closed tasks in a locking column are read-only (task-approval/).
  await assertTaskUnlocked(id);
  const existingTask = await db.query.taskTable.findFirst({
    where: eq(taskTable.id, id),
  });

  if (!existingTask) {
    throw new HTTPException(404, {
      message: "Task not found",
    });
  }

  const aiProvenance = await nextAiProvenance({
    existing: existingTask.aiProvenance,
    changed: (existingTask.description ?? "") !== description,
    workspaceId: ai?.workspaceId,
    userId: currentUserId,
    assist: ai?.assist,
  });

  const [updatedTask] = await db
    .update(taskTable)
    .set({
      description,
      ...(aiProvenance !== undefined ? { aiProvenance } : {}),
    })
    .where(
      and(
        eq(taskTable.id, id),
        // Checked by the write itself: two saves can't both pass.
        basedOn === undefined
          ? undefined
          : sql`coalesce(${taskTable.description}, '') = ${basedOn}`,
      ),
    )
    .returning();

  if (!updatedTask && basedOn !== undefined)
    throw await descriptionConflict(id);
  if (!updatedTask) {
    throw new HTTPException(500, {
      message: "Failed to update task description",
    });
  }

  await recordDescriptionVersion({
    taskId: updatedTask.id,
    previous: basedOn ?? existingTask.description,
    previousSavedAt: existingTask.updatedAt,
    next: description,
    authorId: currentUserId,
    forceNew: forceNewVersion,
  }).catch((error) => {
    console.error("Failed to record a description version:", error);
  });

  await publishEvent("task.description_changed", {
    taskId: updatedTask.id,
    projectId: updatedTask.projectId,
    userId: currentUserId,
    oldDescription: existingTask.description,
    newDescription: description,
    type: "description_changed",
  });

  deleteOrphanedAssets(existingTask.description, description, {
    taskId: id,
  }).catch(() => {});

  // Indexes the description's mentions; members this edit newly mentions
  // (not the editor) are subscribed and notified.
  await syncMentions({
    taskId: updatedTask.id,
    commentId: null,
    previous: existingTask.description,
    next: description,
    actorId: currentUserId,
    mode: "interactive",
  });

  return withAssigneeIds(updatedTask);
}

export default updateTaskDescription;

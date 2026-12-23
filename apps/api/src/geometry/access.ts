import { and, eq, isNull } from "drizzle-orm";
import type { Context, Next } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  assetTable,
  geometryModelTable,
  projectTable,
  recordAttachmentTable,
  taskTable,
} from "../database/schema";
import { openableFile } from "../record-file/open-file";
import { hasWorkspacePermission } from "../utils/require-workspace-permission";
import { validateWorkspaceAccess } from "../utils/validate-workspace-access";

// A model is read by whoever may open the file it was made of, and by nobody
// else: the parts tree and the dimensions say what the file says.

export const MODEL_NOT_FOUND = "3D model not found";

async function loadModel(id: string) {
  const [row] = await db
    .select({
      model: geometryModelTable,
      file: {
        id: recordAttachmentTable.id,
        recordType: recordAttachmentTable.recordType,
        recordId: recordAttachmentTable.recordId,
        fileName: recordAttachmentTable.fileName,
        objectKey: recordAttachmentTable.objectKey,
      },
      task: {
        id: taskTable.id,
        projectId: taskTable.projectId,
        fileName: assetTable.filename,
        objectKey: assetTable.objectKey,
      },
    })
    .from(geometryModelTable)
    .leftJoin(
      recordAttachmentTable,
      eq(recordAttachmentTable.id, geometryModelTable.fileId),
    )
    .leftJoin(assetTable, eq(assetTable.id, geometryModelTable.assetId))
    // Anything in the trash reads as gone.
    .leftJoin(
      taskTable,
      and(eq(taskTable.id, assetTable.taskId), isNull(taskTable.deletedAt)),
    )
    .leftJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(and(eq(geometryModelTable.id, id), isNull(projectTable.deletedAt)))
    .limit(1);
  return row ?? null;
}

export type ModelSource = {
  model: typeof geometryModelTable.$inferSelect;
  fileName: string;
  objectKey: string;
  /** Set for a record's file. */
  file: { id: string; recordType: string; recordId: string } | null;
  /** Set for a task's attachment. */
  task: { id: string; projectId: string } | null;
};

const missing = () => new HTTPException(404, { message: MODEL_NOT_FOUND });

/**
 * A task right on a task attachment, within the project role of a restricted
 * project. projectId is set only for this question, so the item checks of the
 * draft BOM routes keep the workspace role alone.
 */
export async function hasTaskRight(
  c: Context,
  projectId: string,
  action: "read" | "update",
) {
  const before = c.get("projectId");
  c.set("projectId", projectId);
  try {
    return await hasWorkspacePermission(c, { task: [action] });
  } finally {
    c.set("projectId", before);
  }
}

/** The model `id`, for a caller who may open its file; everyone else 404. */
async function openModel(c: Context, id: string): Promise<ModelSource> {
  const userId = c.get("userId");
  if (!userId) throw new HTTPException(401, { message: "Unauthorized" });
  const row = await loadModel(id);
  if (!row) throw missing();
  const { model, file, task } = row;
  try {
    await validateWorkspaceAccess(
      userId,
      model.workspaceId,
      c.get("apiKey")?.id,
      task?.projectId ?? null,
    );
    // The permission checks below read it from the request.
    c.set("workspaceId", model.workspaceId);
    if (file) {
      // A floor model is only looked at: nothing made again from it.
      await openableFile(c, model.workspaceId, file.id, {
        floorModel: c.req.method === "GET" ? "view" : undefined,
      });
      return {
        model,
        file: {
          id: file.id,
          recordType: file.recordType,
          recordId: file.recordId,
        },
        task: null,
        fileName: file.fileName,
        objectKey: file.objectKey,
      };
    }
    if (
      !task?.id ||
      !task.projectId ||
      !task.fileName ||
      !task.objectKey ||
      !(await hasTaskRight(c, task.projectId, "read"))
    ) {
      throw missing();
    }
    return {
      model,
      file: null,
      task: { id: task.id, projectId: task.projectId },
      fileName: task.fileName,
      objectKey: task.objectKey,
    };
  } catch (error) {
    // Nobody learns that a model they can't open exists. A switched-off app
    // still answers APP_DISABLED (its own response).
    if (
      error instanceof HTTPException &&
      !error.res &&
      (error.status === 403 || error.status === 404)
    ) {
      throw missing();
    }
    throw error;
  }
}

/**
 * Route middleware for `{modelId}`: sets `workspaceId` and `source`. Reads
 * the raw path, as middleware runs before the validators.
 */
export async function modelAccess(c: Context, next: Next) {
  c.set("source", await openModel(c, c.req.param("modelId") ?? ""));
  return next();
}

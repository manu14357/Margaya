import type { Context, Next } from "hono";
import { HTTPException } from "hono/http-exception";
import { assertRecordAccess } from "../app-record/access";
import { storedFileFilter } from "../record-file/access";
import {
  canReadFile,
  loadRecordFile,
  memberRole,
  RECORD_FILE_NOT_FOUND,
} from "../record-file/service";
import { validateWorkspaceAccess } from "../utils/validate-workspace-access";
import { DRAWING_NOT_FOUND, findDrawing } from "./service";

/**
 * Resolves `{drawingId}`, checks the caller may use its workspace and open
 * its file, and sets `workspaceId` plus the row. Everyone else gets 404: the
 * balloons repeat what the file says. Reads the raw param: route middleware
 * runs before the validators.
 */
export function drawingAccess() {
  return async (c: Context, next: Next) => {
    const userId = c.get("userId");
    if (!userId) throw new HTTPException(401, { message: "Unauthorized" });
    const missing = () =>
      new HTTPException(404, { message: DRAWING_NOT_FOUND });
    const id = c.req.param("drawingId");
    const drawing = id ? await findDrawing(id) : null;
    if (!drawing) throw missing();
    try {
      await validateWorkspaceAccess(
        userId,
        drawing.workspaceId,
        c.get("apiKey")?.id,
      );
    } catch (error) {
      if (
        error instanceof HTTPException &&
        (error.status === 403 || error.status === 404)
      ) {
        throw missing();
      }
      throw error;
    }
    if (drawing.fileId) {
      const file = await loadRecordFile(drawing.workspaceId, drawing.fileId);
      const role = await memberRole(userId, drawing.workspaceId);
      if (file && !canReadFile(file, role)) throw missing();
    }
    c.set("workspaceId", drawing.workspaceId);
    c.set("drawing", drawing);
    return next();
  };
}

export type SourceFile = {
  recordType: string;
  recordId: string;
  fileId: string;
};

/**
 * Refuses a file of another record the caller could not open there (its
 * permission, app, visibility and read roles), as if it was missing.
 */
export async function assertSourceFile(
  c: Context,
  workspaceId: string,
  source: SourceFile,
) {
  await assertRecordAccess(c, {
    workspaceId,
    recordType: source.recordType,
    recordId: source.recordId,
    need: "read",
  });
  const file = await loadRecordFile(workspaceId, source.fileId);
  if (
    !file ||
    file.recordType !== source.recordType ||
    file.recordId !== source.recordId ||
    !canReadFile(file, await memberRole(c.get("userId"), workspaceId)) ||
    !(await storedFileFilter(c, [file.recordType]))(file)
  ) {
    throw new HTTPException(404, { message: RECORD_FILE_NOT_FOUND });
  }
  return file;
}

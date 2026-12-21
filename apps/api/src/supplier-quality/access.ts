import type { Context, Next } from "hono";
import { HTTPException } from "hono/http-exception";
import { validateWorkspaceAccess } from "../utils/validate-workspace-access";
import { SCAR_NOT_FOUND, scarAndProject } from "./scars";

/**
 * Resolves `{scarId}` to its SCAR, checks the caller may use its workspace
 * and see its NCR's project, and sets `workspaceId` and `projectId` for the
 * permission check that follows. Someone who can't see it gets 404. Reads
 * the raw param: route middleware runs before the validators.
 */
export function scarAccess(idKey = "scarId") {
  return async (c: Context, next: Next) => {
    const userId = c.get("userId");
    if (!userId) throw new HTTPException(401, { message: "Unauthorized" });
    const id = c.req.param(idKey);
    const row = id ? await scarAndProject(id) : null;
    if (!row) throw new HTTPException(404, { message: SCAR_NOT_FOUND });
    try {
      await validateWorkspaceAccess(
        userId,
        row.scar.workspaceId,
        c.get("apiKey")?.id,
        row.projectId,
      );
    } catch (error) {
      if (
        error instanceof HTTPException &&
        (error.status === 403 || error.status === 404)
      ) {
        throw new HTTPException(404, { message: SCAR_NOT_FOUND });
      }
      throw error;
    }
    c.set("workspaceId", row.scar.workspaceId);
    c.set("projectId", row.projectId);
    return next();
  };
}

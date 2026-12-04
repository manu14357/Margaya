import { eq } from "drizzle-orm";
import type { Context, Next } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { projectTable, wallboardTable } from "../database/schema";
import { validateWorkspaceAccess } from "../utils/validate-workspace-access";

export const WALLBOARD_NOT_FOUND = "Wallboard not found";

/**
 * Resolves the wallboard in the path to its project and workspace, checks
 * that the caller may use that workspace and see the project (a restricted
 * project the caller can't see answers 404), and sets `workspaceId` and
 * `projectId` so `requireWorkspacePermission` applies the project role cap.
 * Reads the raw path param: route middleware runs before the validators.
 */
export function wallboardAccess(idKey = "id") {
  return async (c: Context, next: Next) => {
    const userId = c.get("userId");
    if (!userId) throw new HTTPException(401, { message: "Unauthorized" });

    const wallboardId = c.req.param(idKey);
    const [row] = wallboardId
      ? await db
          .select({
            workspaceId: wallboardTable.workspaceId,
            projectId: wallboardTable.projectId,
            deletedAt: projectTable.deletedAt,
          })
          .from(wallboardTable)
          .innerJoin(
            projectTable,
            eq(projectTable.id, wallboardTable.projectId),
          )
          .where(eq(wallboardTable.id, wallboardId))
          .limit(1)
      : [];
    // A trashed project's wallboards read as gone (C7).
    if (!row || row.deletedAt) {
      throw new HTTPException(404, { message: WALLBOARD_NOT_FOUND });
    }

    try {
      await validateWorkspaceAccess(
        userId,
        row.workspaceId,
        c.get("apiKey")?.id,
        row.projectId,
      );
    } catch (error) {
      // Outside the workspace or project, the wallboard doesn't exist.
      if (error instanceof HTTPException && error.status === 404) {
        throw new HTTPException(404, { message: WALLBOARD_NOT_FOUND });
      }
      throw error;
    }

    c.set("workspaceId", row.workspaceId);
    c.set("projectId", row.projectId);
    return next();
  };
}

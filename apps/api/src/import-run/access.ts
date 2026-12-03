import { eq } from "drizzle-orm";
import type { Context, Next } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { importRunTable, projectTable } from "../database/schema";
import { hiddenProjectIds } from "../project/visibility";
import { validateWorkspaceAccess } from "../utils/validate-workspace-access";

export const IMPORT_RUN_NOT_FOUND = "Import not found";

/**
 * Loads the run in the path for the person who started it, and sets
 * `workspaceId`, `projectId` and `importRun`. Anyone else, and a requester
 * who can no longer reach the workspace or the project (restricted
 * projects), gets the same 404 as for a missing run: a report names pages,
 * issues and people of that project. Reads the raw path param: route
 * middleware runs before the validators.
 */
export function importRunAccess(idKey = "id") {
  return async (c: Context, next: Next) => {
    const userId = c.get("userId");
    if (!userId) throw new HTTPException(401, { message: "Unauthorized" });

    const runId = c.req.param(idKey);
    const [row] = runId
      ? await db
          .select()
          .from(importRunTable)
          .where(eq(importRunTable.id, runId))
          .limit(1)
      : [];
    if (!row || row.requestedBy !== userId) {
      throw new HTTPException(404, { message: IMPORT_RUN_NOT_FOUND });
    }
    try {
      await validateWorkspaceAccess(
        userId,
        row.workspaceId,
        c.get("apiKey")?.id,
        row.projectId,
      );
    } catch (error) {
      if (error instanceof HTTPException && error.status < 500) {
        throw new HTTPException(404, { message: IMPORT_RUN_NOT_FOUND });
      }
      throw error;
    }
    const hidden = await hiddenProjectIds(userId, row.workspaceId);
    if (hidden.includes(row.projectId)) {
      throw new HTTPException(404, { message: IMPORT_RUN_NOT_FOUND });
    }
    c.set("workspaceId", row.workspaceId);
    c.set("importRun", row);
    return next();
  };
}

export const IMPORT_PROJECT_NOT_FOUND = "Project not found";

/**
 * Workspace access for the project in the path, without touching the
 * request body: the shared project lookup reads the body as JSON to find an
 * id, and here the body is the uploaded file. A project the caller can't
 * reach answers 404 whatever the reason (another workspace, a restricted
 * project, an API key limited to other projects, the trash): an import must
 * not tell an outsider that the project exists.
 */
export function importProjectAccess(idKey = "projectId") {
  return async (c: Context, next: Next) => {
    const userId = c.get("userId");
    if (!userId) throw new HTTPException(401, { message: "Unauthorized" });

    const projectId = c.req.param(idKey);
    const [project] = projectId
      ? await db
          .select({
            workspaceId: projectTable.workspaceId,
            deletedAt: projectTable.deletedAt,
          })
          .from(projectTable)
          .where(eq(projectTable.id, projectId))
          .limit(1)
      : [];
    if (!projectId || !project || project.deletedAt) {
      throw new HTTPException(404, { message: IMPORT_PROJECT_NOT_FOUND });
    }
    try {
      await validateWorkspaceAccess(
        userId,
        project.workspaceId,
        c.get("apiKey")?.id,
        projectId,
      );
    } catch (error) {
      if (error instanceof HTTPException && error.status === 403) {
        throw new HTTPException(404, { message: IMPORT_PROJECT_NOT_FOUND });
      }
      throw error;
    }
    c.set("workspaceId", project.workspaceId);
    c.set("projectId", projectId);
    return next();
  };
}

import { and, eq, isNull } from "drizzle-orm";
import type { Context, Next } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { projectTable, serviceJobTable, taskTable } from "../database/schema";
import { validateWorkspaceAccess } from "../utils/validate-workspace-access";
import { SERVICE_JOB_NOT_FOUND } from "./service";

/**
 * For routes that name a job: checks that the caller may use the workspace
 * and see the project the job's task is in now; anyone else gets the 404 of
 * a missing job. Sets `workspaceId` and `projectId` for the app gate and the
 * permission check after it. Reads the raw path: route middleware runs
 * before the validators.
 */
export function serviceJobAccess() {
  return async (c: Context, next: Next) => {
    const userId = c.get("userId") as string | undefined;
    if (!userId) throw new HTTPException(401, { message: "Unauthorized" });
    const jobId = c.req.param("jobId");
    const notFound = () =>
      new HTTPException(404, { message: SERVICE_JOB_NOT_FOUND });
    const [found] = jobId
      ? await db
          .select({
            workspaceId: serviceJobTable.workspaceId,
            projectId: taskTable.projectId,
          })
          .from(serviceJobTable)
          .innerJoin(taskTable, eq(taskTable.id, serviceJobTable.taskId))
          .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
          .where(
            and(
              eq(serviceJobTable.id, jobId),
              isNull(taskTable.deletedAt),
              isNull(projectTable.deletedAt),
            ),
          )
          .limit(1)
      : [];
    if (!found || found.workspaceId !== c.req.param("workspaceId")) {
      throw notFound();
    }
    try {
      await validateWorkspaceAccess(
        userId,
        found.workspaceId,
        c.get("apiKey")?.id,
        found.projectId,
      );
    } catch (error) {
      if (
        error instanceof HTTPException &&
        (error.status === 403 || error.status === 404)
      ) {
        throw notFound();
      }
      throw error;
    }
    c.set("workspaceId", found.workspaceId);
    c.set("projectId", found.projectId);
    return next();
  };
}

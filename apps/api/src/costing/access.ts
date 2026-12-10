import { and, eq, isNull } from "drizzle-orm";
import type { Context, Next } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { projectTable, taskTable } from "../database/schema";
import { PROJECT_NOT_FOUND } from "../project/visibility";
import { validateWorkspaceAccess } from "../utils/validate-workspace-access";
import { EXPENSE_NOT_FOUND, loadExpenseScope } from "./expenses";

const TASK_NOT_FOUND = "Task not found";

/**
 * Checks the caller may use the workspace and see the project, and sets
 * `workspaceId` and `projectId`. A workspace the caller is not in answers
 * 404 like an unknown id, so a project's existence (and that it has costs)
 * is never confirmed to an outsider.
 */
async function enterProject(
  c: Context,
  scope: { workspaceId: string; projectId: string },
  notFound: string,
) {
  try {
    await validateWorkspaceAccess(
      c.get("userId"),
      scope.workspaceId,
      c.get("apiKey")?.id,
      scope.projectId,
    );
  } catch (error) {
    if (error instanceof HTTPException && error.status === 403) {
      throw new HTTPException(404, { message: notFound });
    }
    throw error;
  }
  c.set("workspaceId", scope.workspaceId);
  c.set("projectId", scope.projectId);
}

/**
 * Resolves `{projectId}` to its live project for the costing routes. A
 * trashed, unknown, hidden or other workspace's project answers 404. Reads
 * the raw param: route middleware runs before the validators.
 */
export function costingProjectAccess(idKey = "projectId") {
  return async (c: Context, next: Next) => {
    if (!c.get("userId")) {
      throw new HTTPException(401, { message: "Unauthorized" });
    }
    const id = c.req.param(idKey);
    const [project] = id
      ? await db
          .select({ workspaceId: projectTable.workspaceId })
          .from(projectTable)
          .where(and(eq(projectTable.id, id), isNull(projectTable.deletedAt)))
          .limit(1)
      : [];
    if (!project || !id) {
      throw new HTTPException(404, { message: PROJECT_NOT_FOUND });
    }
    await enterProject(
      c,
      { workspaceId: project.workspaceId, projectId: id },
      PROJECT_NOT_FOUND,
    );
    return next();
  };
}

/** Resolves `{taskId}` to its live task's project, like costingProjectAccess. */
export function costingTaskAccess(idKey = "taskId") {
  return async (c: Context, next: Next) => {
    if (!c.get("userId")) {
      throw new HTTPException(401, { message: "Unauthorized" });
    }
    const id = c.req.param(idKey);
    const [task] = id
      ? await db
          .select({
            workspaceId: projectTable.workspaceId,
            projectId: projectTable.id,
          })
          .from(taskTable)
          .innerJoin(projectTable, eq(taskTable.projectId, projectTable.id))
          .where(
            and(
              eq(taskTable.id, id),
              isNull(taskTable.deletedAt),
              isNull(projectTable.deletedAt),
            ),
          )
          .limit(1)
      : [];
    if (!task) throw new HTTPException(404, { message: TASK_NOT_FOUND });
    await enterProject(c, task, TASK_NOT_FOUND);
    return next();
  };
}

/**
 * Resolves `{id}` to its expense, checks the caller may use its workspace
 * and project, and sets `workspaceId` and `projectId`, so permission checks
 * apply the caller's project role. An expense the caller can't reach (other
 * workspace, hidden restricted project) answers 404. Reads the raw param:
 * route middleware runs before the validators.
 */
export function expenseAccess(idKey = "id") {
  return async (c: Context, next: Next) => {
    const userId = c.get("userId");
    if (!userId) throw new HTTPException(401, { message: "Unauthorized" });
    const id = c.req.param(idKey);
    const expense = id ? await loadExpenseScope(id) : null;
    if (!expense) throw new HTTPException(404, { message: EXPENSE_NOT_FOUND });
    try {
      await validateWorkspaceAccess(
        userId,
        expense.workspaceId,
        c.get("apiKey")?.id,
        expense.projectId,
      );
    } catch (error) {
      if (error instanceof HTTPException && error.status === 403) {
        throw new HTTPException(404, { message: EXPENSE_NOT_FOUND });
      }
      throw error;
    }
    c.set("workspaceId", expense.workspaceId);
    c.set("projectId", expense.projectId);
    c.set("expenseSubmittedBy", expense.submittedBy);
    return next();
  };
}

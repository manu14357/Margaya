import { eq } from "drizzle-orm";
import type { Context, Next } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  qualityIssueTable,
  qualityIssueTypeTable,
  taskTable,
} from "../database/schema";
import { validateWorkspaceAccess } from "../utils/validate-workspace-access";

export const ISSUE_NOT_FOUND = "NCR not found";
export const ISSUE_TYPE_NOT_FOUND = "NCR type not found";

export type IssueRow = typeof qualityIssueTable.$inferSelect;

/**
 * Resolves `{issueId}` to its NCR, checks the caller may use its workspace
 * and see its project, and sets `workspaceId` and `projectId` (so a
 * restricted project's role ceiling applies to the permission check that
 * follows) plus the row for the handler. Someone who can't see it gets 404.
 * The project is the one the NCR's task is in now: the stored copy follows
 * a moved task through a subscriber, which may not have run yet. Reads the
 * raw param: route middleware runs before the validators.
 */
export function issueAccess(idKey = "issueId") {
  return async (c: Context, next: Next) => {
    const userId = c.get("userId");
    if (!userId) throw new HTTPException(401, { message: "Unauthorized" });
    const id = c.req.param(idKey);
    const [row] = id
      ? await db
          .select({
            issue: qualityIssueTable,
            taskProjectId: taskTable.projectId,
          })
          .from(qualityIssueTable)
          .leftJoin(taskTable, eq(taskTable.id, qualityIssueTable.taskId))
          .where(eq(qualityIssueTable.id, id))
          .limit(1)
      : [];
    if (!row) throw new HTTPException(404, { message: ISSUE_NOT_FOUND });
    const issue: IssueRow = {
      ...row.issue,
      projectId: row.taskProjectId ?? row.issue.projectId,
    };
    try {
      await validateWorkspaceAccess(
        userId,
        issue.workspaceId,
        c.get("apiKey")?.id,
        issue.projectId,
      );
    } catch (error) {
      if (
        error instanceof HTTPException &&
        (error.status === 403 || error.status === 404)
      ) {
        throw new HTTPException(404, { message: ISSUE_NOT_FOUND });
      }
      throw error;
    }
    c.set("workspaceId", issue.workspaceId);
    c.set("projectId", issue.projectId);
    c.set("qualityIssue", issue);
    return next();
  };
}

/** Resolves `{typeId}` to its NCR type and workspace, like issueAccess. */
export function issueTypeAccess(idKey = "typeId") {
  return async (c: Context, next: Next) => {
    const userId = c.get("userId");
    if (!userId) throw new HTTPException(401, { message: "Unauthorized" });
    const id = c.req.param(idKey);
    const [type] = id
      ? await db
          .select({ workspaceId: qualityIssueTypeTable.workspaceId })
          .from(qualityIssueTypeTable)
          .where(eq(qualityIssueTypeTable.id, id))
          .limit(1)
      : [];
    if (!type) throw new HTTPException(404, { message: ISSUE_TYPE_NOT_FOUND });
    try {
      await validateWorkspaceAccess(
        userId,
        type.workspaceId,
        c.get("apiKey")?.id,
      );
    } catch (error) {
      if (error instanceof HTTPException && error.status === 403) {
        throw new HTTPException(404, { message: ISSUE_TYPE_NOT_FOUND });
      }
      throw error;
    }
    c.set("workspaceId", type.workspaceId);
    return next();
  };
}

import { and, eq, isNull } from "drizzle-orm";
import type { Context, Next } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  changeRequestCategoryTable,
  changeRequestItemTable,
  changeRequestTable,
  taskTable,
} from "../database/schema";
import { validateWorkspaceAccess } from "../utils/validate-workspace-access";

// Resolvers for routes that name a change request, an affected item or a
// category instead of a workspace. Each loads the row from the raw path
// param (route middleware runs before the validators), checks the caller may
// use its workspace and, for change requests, see the project its task is in
// now, then sets `workspaceId` (and `projectId`) for the app gate and the
// permission check after it. Someone who can't see it gets 404. A change
// request whose task is in the trash reads as missing too.

export const CHANGE_REQUEST_NOT_FOUND = "Change request not found";
export const CHANGE_ITEM_NOT_FOUND = "Affected item not found";
export const CATEGORY_NOT_FOUND = "Change request category not found";

export type ChangeRequestRow = typeof changeRequestTable.$inferSelect & {
  projectId: string;
};
export type ChangeItemRow = typeof changeRequestItemTable.$inferSelect;

/** The change request with its task's current project, or null. */
export async function loadChangeRequest(
  id: string,
): Promise<ChangeRequestRow | null> {
  const [row] = await db
    .select({
      changeRequest: changeRequestTable,
      projectId: taskTable.projectId,
    })
    .from(changeRequestTable)
    .innerJoin(taskTable, eq(taskTable.id, changeRequestTable.taskId))
    .where(and(eq(changeRequestTable.id, id), isNull(taskTable.deletedAt)))
    .limit(1);
  return row ? { ...row.changeRequest, projectId: row.projectId } : null;
}

async function admit(
  c: Context,
  record: { workspaceId: string; projectId?: string | null },
  notFound: string,
) {
  const userId = c.get("userId");
  if (!userId) throw new HTTPException(401, { message: "Unauthorized" });
  try {
    await validateWorkspaceAccess(
      userId,
      record.workspaceId,
      c.get("apiKey")?.id,
      record.projectId ?? null,
    );
  } catch (error) {
    if (
      error instanceof HTTPException &&
      (error.status === 403 || error.status === 404)
    ) {
      throw new HTTPException(404, { message: notFound });
    }
    throw error;
  }
  c.set("workspaceId", record.workspaceId);
  if (record.projectId) c.set("projectId", record.projectId);
}

/** `{changeRequestId}`: sets workspaceId, projectId and `changeRequest`. */
export function changeRequestAccess(idKey = "changeRequestId") {
  return async (c: Context, next: Next) => {
    const id = c.req.param(idKey);
    const record = id ? await loadChangeRequest(id) : null;
    if (!record) {
      throw new HTTPException(404, { message: CHANGE_REQUEST_NOT_FOUND });
    }
    await admit(c, record, CHANGE_REQUEST_NOT_FOUND);
    c.set("changeRequest", record);
    return next();
  };
}

/** `{changeItemId}`: also sets `changeItem`. */
export function changeItemAccess(idKey = "changeItemId") {
  return async (c: Context, next: Next) => {
    const id = c.req.param(idKey);
    const [item] = id
      ? await db
          .select()
          .from(changeRequestItemTable)
          .where(eq(changeRequestItemTable.id, id))
          .limit(1)
      : [];
    const record = item ? await loadChangeRequest(item.changeRequestId) : null;
    if (!item || !record) {
      throw new HTTPException(404, { message: CHANGE_ITEM_NOT_FOUND });
    }
    await admit(c, record, CHANGE_ITEM_NOT_FOUND);
    c.set("changeRequest", record);
    c.set("changeItem", item);
    return next();
  };
}

/** `{categoryId}`: sets workspaceId. */
export function categoryAccess(idKey = "categoryId") {
  return async (c: Context, next: Next) => {
    const id = c.req.param(idKey);
    const [category] = id
      ? await db
          .select({ workspaceId: changeRequestCategoryTable.workspaceId })
          .from(changeRequestCategoryTable)
          .where(eq(changeRequestCategoryTable.id, id))
          .limit(1)
      : [];
    if (!category) {
      throw new HTTPException(404, { message: CATEGORY_NOT_FOUND });
    }
    await admit(c, category, CATEGORY_NOT_FOUND);
    return next();
  };
}

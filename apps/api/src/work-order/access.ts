import { and, eq, isNull } from "drizzle-orm";
import type { Context, Next } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  projectTable,
  taskTable,
  workOrderOperationTable,
  workOrderTable,
} from "../database/schema";
import { validateWorkspaceAccess } from "../utils/validate-workspace-access";
import { OPERATION_NOT_FOUND, WORK_ORDER_NOT_FOUND } from "./service";

// Resolvers for routes that name a work order or an operation. Route
// middleware runs before the validators, so they read the raw path. Each
// checks that the caller may use the workspace and see the project the
// order's task is in now; anyone else gets 404. They set `workspaceId` and
// `projectId` for the app gate and the permission check after them.

type Found = { workspaceId: string; projectId: string };

function resolver(
  idKey: string,
  notFound: string,
  find: (id: string) => Promise<Found | undefined>,
) {
  return async (c: Context, next: Next) => {
    const userId = c.get("userId") as string | undefined;
    if (!userId) throw new HTTPException(401, { message: "Unauthorized" });
    const id = c.req.param(idKey);
    const named = c.req.param("workspaceId");
    const found = id ? await find(id) : undefined;
    if (!found || (named && named !== found.workspaceId)) {
      throw new HTTPException(404, { message: notFound });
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
        throw new HTTPException(404, { message: notFound });
      }
      throw error;
    }
    c.set("workspaceId", found.workspaceId);
    c.set("projectId", found.projectId);
    return next();
  };
}

const place = {
  workspaceId: workOrderTable.workspaceId,
  projectId: taskTable.projectId,
};
const live = and(isNull(taskTable.deletedAt), isNull(projectTable.deletedAt));

/** `{orderId}`: 404 unless the caller sees the order's project. */
export function workOrderAccess(idKey = "orderId") {
  return resolver(idKey, WORK_ORDER_NOT_FOUND, async (id) => {
    const [row] = await db
      .select(place)
      .from(workOrderTable)
      .innerJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
      .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
      .where(and(eq(workOrderTable.id, id), live))
      .limit(1);
    return row;
  });
}

/** `{projectId}`: 404 unless the caller sees the project. */
export function projectAccess() {
  return resolver("projectId", "Project not found", async (id) => {
    const [row] = await db
      .select({
        workspaceId: projectTable.workspaceId,
        projectId: projectTable.id,
      })
      .from(projectTable)
      .where(and(eq(projectTable.id, id), isNull(projectTable.deletedAt)))
      .limit(1);
    return row;
  });
}

/** `{operationId}`: as workOrderAccess, by one of its operations. */
export function operationAccess(idKey = "operationId") {
  return resolver(idKey, OPERATION_NOT_FOUND, async (id) => {
    const [row] = await db
      .select(place)
      .from(workOrderOperationTable)
      .innerJoin(
        workOrderTable,
        eq(workOrderTable.id, workOrderOperationTable.workOrderId),
      )
      .innerJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
      .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
      .where(and(eq(workOrderOperationTable.id, id), live))
      .limit(1);
    return row;
  });
}

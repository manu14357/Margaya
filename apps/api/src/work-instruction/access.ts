import { and, eq, isNull, or } from "drizzle-orm";
import type { Context, Next } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  projectTable,
  taskTable,
  workInstructionRunTable,
  workOrderOperationTable,
  workOrderTable,
} from "../database/schema";
import { validateWorkspaceAccess } from "../utils/validate-workspace-access";
import { RUN_NOT_FOUND, TASK_NOT_FOUND } from "./types";

// Resolvers for a run and for a task's instruction. A run belongs to the
// project its task is in now (the work order's task, for an operation), so
// someone who can't see that project gets the 404 of a missing run. They
// read the raw path, because route middleware runs before the validators,
// and set `workspaceId` and `projectId` for the checks after them.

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
    const found = id ? await find(id) : undefined;
    if (!found || found.workspaceId !== c.req.param("workspaceId")) {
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

/** The task a run is for: its own, or its operation's order's. */
export const runTaskJoin = or(
  eq(taskTable.id, workInstructionRunTable.taskId),
  eq(taskTable.id, workOrderTable.taskId),
);

const live = and(isNull(taskTable.deletedAt), isNull(projectTable.deletedAt));

/** `{runId}`: 404 unless the caller sees the run's project. */
export const runAccess = () =>
  resolver("runId", RUN_NOT_FOUND, async (id) => {
    const [row] = await db
      .select({
        workspaceId: workInstructionRunTable.workspaceId,
        projectId: taskTable.projectId,
      })
      .from(workInstructionRunTable)
      .leftJoin(
        workOrderOperationTable,
        eq(workOrderOperationTable.id, workInstructionRunTable.operationId),
      )
      .leftJoin(
        workOrderTable,
        eq(workOrderTable.id, workOrderOperationTable.workOrderId),
      )
      .innerJoin(taskTable, runTaskJoin)
      .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
      .where(and(eq(workInstructionRunTable.id, id), live))
      .limit(1);
    return row;
  });

/** `{taskId}`: 404 unless the caller sees the task's project. */
export const taskAccess = () =>
  resolver("taskId", TASK_NOT_FOUND, async (id) => {
    const [row] = await db
      .select({
        workspaceId: projectTable.workspaceId,
        projectId: taskTable.projectId,
      })
      .from(taskTable)
      .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
      .where(and(eq(taskTable.id, id), live))
      .limit(1);
    return row;
  });

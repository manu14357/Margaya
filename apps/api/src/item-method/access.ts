import { eq } from "drizzle-orm";
import type { Context, Next } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  itemCostRollupTable,
  itemMethodLineTable,
  itemMethodOperationTable,
  itemMethodTable,
  itemOperationParameterTable,
  itemOperationStepTable,
  itemOperationToolTable,
  itemTable,
} from "../database/schema";
import { validateWorkspaceAccess } from "../utils/validate-workspace-access";
import {
  ITEM_NOT_FOUND,
  LINE_NOT_FOUND,
  METHOD_NOT_FOUND,
  OPERATION_NOT_FOUND,
  PARAMETER_NOT_FOUND,
  ROLLUP_NOT_FOUND,
  STEP_NOT_FOUND,
  TOOL_NOT_FOUND,
} from "./types";

// Resolvers for routes that name an item, a method or one of its rows
// instead of a workspace. Each reads the raw path param (route middleware
// runs before the validators), loads the row's workspace, checks the caller
// may use it, and sets `workspaceId` for the permission check and the app
// gate after it. Someone outside the workspace gets 404, never 403, so they
// can't tell the record exists. Items are workspace records: no project.

// Row routes also set `methodId`, the method the row belongs to, so the
// handler can answer with that method's fresh detail.
type Scope = { workspaceId: string; methodId?: string };

function scopeAccess(
  param: string,
  load: (id: string) => Promise<Scope | undefined>,
  notFound: string,
) {
  return async (c: Context, next: Next) => {
    const userId = c.get("userId");
    if (!userId) throw new HTTPException(401, { message: "Unauthorized" });
    const id = c.req.param(param);
    const scope = id ? await load(id) : undefined;
    if (!scope) throw new HTTPException(404, { message: notFound });
    try {
      await validateWorkspaceAccess(
        userId,
        scope.workspaceId,
        c.get("apiKey")?.id,
        null,
      );
    } catch (error) {
      if (error instanceof HTTPException && error.status === 403) {
        throw new HTTPException(404, { message: notFound });
      }
      throw error;
    }
    c.set("workspaceId", scope.workspaceId);
    if (scope.methodId) c.set("methodId", scope.methodId);
    return next();
  };
}

async function first<T>(rows: Promise<T[]>): Promise<T | undefined> {
  return (await rows)[0];
}

export const itemAccess = scopeAccess(
  "itemId",
  (id) =>
    first(
      db
        .select({ workspaceId: itemTable.workspaceId })
        .from(itemTable)
        .where(eq(itemTable.id, id))
        .limit(1),
    ),
  ITEM_NOT_FOUND,
);

export const methodAccess = scopeAccess(
  "methodId",
  (id) =>
    first(
      db
        .select({
          workspaceId: itemMethodTable.workspaceId,
          methodId: itemMethodTable.id,
        })
        .from(itemMethodTable)
        .where(eq(itemMethodTable.id, id))
        .limit(1),
    ),
  METHOD_NOT_FOUND,
);

export const lineAccess = scopeAccess(
  "lineId",
  (id) =>
    first(
      db
        .select({
          workspaceId: itemMethodLineTable.workspaceId,
          methodId: itemMethodLineTable.methodId,
        })
        .from(itemMethodLineTable)
        .where(eq(itemMethodLineTable.id, id))
        .limit(1),
    ),
  LINE_NOT_FOUND,
);

export const operationAccess = scopeAccess(
  "operationId",
  (id) =>
    first(
      db
        .select({
          workspaceId: itemMethodOperationTable.workspaceId,
          methodId: itemMethodOperationTable.methodId,
        })
        .from(itemMethodOperationTable)
        .where(eq(itemMethodOperationTable.id, id))
        .limit(1),
    ),
  OPERATION_NOT_FOUND,
);

export const stepAccess = scopeAccess(
  "stepId",
  (id) =>
    first(
      db
        .select({
          workspaceId: itemOperationStepTable.workspaceId,
          methodId: itemMethodOperationTable.methodId,
        })
        .from(itemOperationStepTable)
        .innerJoin(
          itemMethodOperationTable,
          eq(itemMethodOperationTable.id, itemOperationStepTable.operationId),
        )
        .where(eq(itemOperationStepTable.id, id))
        .limit(1),
    ),
  STEP_NOT_FOUND,
);

export const toolAccess = scopeAccess(
  "toolId",
  (id) =>
    first(
      db
        .select({
          workspaceId: itemOperationToolTable.workspaceId,
          methodId: itemMethodOperationTable.methodId,
        })
        .from(itemOperationToolTable)
        .innerJoin(
          itemMethodOperationTable,
          eq(itemMethodOperationTable.id, itemOperationToolTable.operationId),
        )
        .where(eq(itemOperationToolTable.id, id))
        .limit(1),
    ),
  TOOL_NOT_FOUND,
);

export const parameterAccess = scopeAccess(
  "parameterId",
  (id) =>
    first(
      db
        .select({
          workspaceId: itemOperationParameterTable.workspaceId,
          methodId: itemMethodOperationTable.methodId,
        })
        .from(itemOperationParameterTable)
        .innerJoin(
          itemMethodOperationTable,
          eq(
            itemMethodOperationTable.id,
            itemOperationParameterTable.operationId,
          ),
        )
        .where(eq(itemOperationParameterTable.id, id))
        .limit(1),
    ),
  PARAMETER_NOT_FOUND,
);

export const rollupAccess = scopeAccess(
  "rollupId",
  (id) =>
    first(
      db
        .select({ workspaceId: itemCostRollupTable.workspaceId })
        .from(itemCostRollupTable)
        .where(eq(itemCostRollupTable.id, id))
        .limit(1),
    ),
  ROLLUP_NOT_FOUND,
);

import type { Context, Next } from "hono";
import { HTTPException } from "hono/http-exception";
import { validateWorkspaceAccess } from "../utils/validate-workspace-access";
import { findPlan, PLAN_NOT_FOUND } from "./service";

/**
 * Resolves `{planId}` to its plan, checks the caller may use its workspace,
 * and sets `workspaceId` plus the row. Someone outside the workspace gets
 * 404. Reads the raw param: route middleware runs before the validators.
 */
export function planAccess(idKey = "planId") {
  return async (c: Context, next: Next) => {
    const userId = c.get("userId");
    if (!userId) throw new HTTPException(401, { message: "Unauthorized" });
    const id = c.req.param(idKey);
    const plan = id ? await findPlan(id) : null;
    if (!plan) throw new HTTPException(404, { message: PLAN_NOT_FOUND });
    try {
      await validateWorkspaceAccess(
        userId,
        plan.workspaceId,
        c.get("apiKey")?.id,
      );
    } catch (error) {
      if (
        error instanceof HTTPException &&
        (error.status === 403 || error.status === 404)
      ) {
        throw new HTTPException(404, { message: PLAN_NOT_FOUND });
      }
      throw error;
    }
    c.set("workspaceId", plan.workspaceId);
    c.set("inspectionPlan", plan);
    return next();
  };
}

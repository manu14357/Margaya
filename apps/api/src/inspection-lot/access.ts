import type { Context, Next } from "hono";
import { HTTPException } from "hono/http-exception";
import { requestHiddenProjectIds } from "../project/visibility";
import { validateWorkspaceAccess } from "../utils/validate-workspace-access";
import { lotProjectId } from "./project";
import { findLot, LOT_NOT_FOUND } from "./service";

/**
 * Resolves `{lotId}` to its lot, checks the caller may use its workspace
 * and see the project of its work or purchase order; sets `workspaceId`, that
 * project (so its role ceiling applies to the check that follows) and the
 * row. Otherwise 404. Reads the raw param: route middleware runs
 * before the validators.
 */
export function lotAccess(idKey = "lotId") {
  return async (c: Context, next: Next) => {
    const userId = c.get("userId");
    if (!userId) throw new HTTPException(401, { message: "Unauthorized" });
    const id = c.req.param(idKey);
    const lot = id ? await findLot(id) : null;
    if (!lot) throw new HTTPException(404, { message: LOT_NOT_FOUND });
    // A shared device records the lot of an operation at the floor and no
    // other: goods-in, final and manual lots name suppliers and receipts.
    if (c.get("apiKey")?.sharedDevice && lot.source !== "operation") {
      throw new HTTPException(404, { message: LOT_NOT_FOUND });
    }
    try {
      await validateWorkspaceAccess(
        userId,
        lot.workspaceId,
        c.get("apiKey")?.id,
      );
    } catch (error) {
      if (
        error instanceof HTTPException &&
        (error.status === 403 || error.status === 404)
      ) {
        throw new HTTPException(404, { message: LOT_NOT_FOUND });
      }
      throw error;
    }
    c.set("workspaceId", lot.workspaceId);
    const projectId = await lotProjectId(lot.id);
    if (projectId && (await requestHiddenProjectIds(c)).includes(projectId)) {
      throw new HTTPException(404, { message: LOT_NOT_FOUND });
    }
    if (projectId) c.set("projectId", projectId);
    c.set("inspectionLot", lot);
    return next();
  };
}

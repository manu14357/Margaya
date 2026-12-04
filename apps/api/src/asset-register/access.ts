import type { Context, Next } from "hono";
import { HTTPException } from "hono/http-exception";
import { validateWorkspaceAccess } from "../utils/validate-workspace-access";
import { ITEM_NOT_FOUND, loadItem } from "./service";

/**
 * Resolves `{id}` to its register item and workspace, checks the caller may
 * use that workspace, and sets `workspaceId` (and the item, for the handler).
 * Reads the raw param: route middleware runs before the validators.
 */
export function registerItemAccess(idKey = "id") {
  return async (c: Context, next: Next) => {
    const userId = c.get("userId");
    if (!userId) throw new HTTPException(401, { message: "Unauthorized" });
    const id = c.req.param(idKey);
    const item = id ? await loadItem(id) : null;
    if (!item) throw new HTTPException(404, { message: ITEM_NOT_FOUND });
    try {
      await validateWorkspaceAccess(
        userId,
        item.workspaceId,
        c.get("apiKey")?.id,
      );
    } catch (error) {
      // Someone outside the workspace can't tell an item exists.
      if (error instanceof HTTPException && error.status === 403) {
        throw new HTTPException(404, { message: ITEM_NOT_FOUND });
      }
      throw error;
    }
    c.set("workspaceId", item.workspaceId);
    c.set("registerItem", item);
    return next();
  };
}

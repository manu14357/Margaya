import type { Context, Next } from "hono";
import { HTTPException } from "hono/http-exception";
import { isWorkspaceGuest } from "../project/visibility";
import { validateWorkspaceAccess } from "../utils/validate-workspace-access";

// Resolvers for routes that name an item or category instead of a
// workspace. Each loads the row from the raw path param (route middleware
// runs before the validators), checks the caller may use its workspace and
// is not a guest (items are workspace records, outside every project), then
// sets `workspaceId` for the permission check and the app gate after it.
// Someone outside answers 404, so they can't tell the row exists.

export function rowAccess<T extends { workspaceId: string }>(
  key: string,
  load: (id: string) => Promise<T | null>,
  notFound: string,
  idKey: string,
) {
  return async (c: Context, next: Next) => {
    const userId = c.get("userId");
    if (!userId) throw new HTTPException(401, { message: "Unauthorized" });
    const id = c.req.param(idKey);
    const row = id ? await load(id) : null;
    if (!row) throw new HTTPException(404, { message: notFound });
    try {
      await validateWorkspaceAccess(
        userId,
        row.workspaceId,
        c.get("apiKey")?.id,
      );
    } catch (error) {
      if (error instanceof HTTPException && error.status === 403) {
        throw new HTTPException(404, { message: notFound });
      }
      throw error;
    }
    if (await isWorkspaceGuest(userId, row.workspaceId)) {
      throw new HTTPException(404, { message: notFound });
    }
    c.set("workspaceId", row.workspaceId);
    c.set(key, row);
    return next();
  };
}

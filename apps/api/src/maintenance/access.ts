import type { Context, Next } from "hono";
import { HTTPException } from "hono/http-exception";
import { validateWorkspaceAccess } from "../utils/validate-workspace-access";

// Resolvers for routes that name a record instead of a workspace. Each loads
// the record from the raw path param (route middleware runs before the
// validators), checks the caller may use its workspace (and, for orders, its
// task's project), then sets `workspaceId` for the app gate and the
// permission check after it. Someone outside answers 404, so they can't tell
// the record exists.

type Loaded = { workspaceId: string; projectId?: string | null };

export function recordAccess<T extends Loaded>(
  key: string,
  load: (id: string) => Promise<T | null>,
  notFound: string,
  idKey = "id",
) {
  return async (c: Context, next: Next) => {
    const userId = c.get("userId");
    if (!userId) throw new HTTPException(401, { message: "Unauthorized" });
    const id = c.req.param(idKey);
    const record = id ? await load(id) : null;
    if (!record) throw new HTTPException(404, { message: notFound });
    try {
      await validateWorkspaceAccess(
        userId,
        record.workspaceId,
        c.get("apiKey")?.id,
        record.projectId ?? null,
      );
    } catch (error) {
      if (error instanceof HTTPException && error.status === 403) {
        throw new HTTPException(404, { message: notFound });
      }
      throw error;
    }
    c.set("workspaceId", record.workspaceId);
    if (record.projectId) c.set("projectId", record.projectId);
    c.set(key, record);
    return next();
  };
}

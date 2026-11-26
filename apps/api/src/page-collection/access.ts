import { eq } from "drizzle-orm";
import type { Context, Next } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { pageCollectionTable } from "../database/schema";
import { validateWorkspaceAccess } from "../utils/validate-workspace-access";

export const PAGE_COLLECTION_NOT_FOUND = "Collection not found";

/**
 * Resolves the collection in the path, then checks workspace access and that
 * the caller owns it (collections are personal; anyone else gets 404). Sets
 * `workspaceId`. Reads the raw param: middleware runs before the validators.
 */
export function pageCollectionAccess(idKey = "id") {
  return async (c: Context, next: Next) => {
    const userId = c.get("userId");
    if (!userId) throw new HTTPException(401, { message: "Unauthorized" });
    const collectionId = c.req.param(idKey);
    const [collection] = collectionId
      ? await db
          .select({
            workspaceId: pageCollectionTable.workspaceId,
            ownerId: pageCollectionTable.ownerId,
          })
          .from(pageCollectionTable)
          .where(eq(pageCollectionTable.id, collectionId))
          .limit(1)
      : [];
    if (!collection || collection.ownerId !== userId) {
      throw new HTTPException(404, { message: PAGE_COLLECTION_NOT_FOUND });
    }
    try {
      await validateWorkspaceAccess(
        userId,
        collection.workspaceId,
        c.get("apiKey")?.id,
      );
    } catch (error) {
      if (error instanceof HTTPException && error.status === 403) {
        throw new HTTPException(404, { message: PAGE_COLLECTION_NOT_FOUND });
      }
      throw error;
    }
    c.set("workspaceId", collection.workspaceId);
    return next();
  };
}

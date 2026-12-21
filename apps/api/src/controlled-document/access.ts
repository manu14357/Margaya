import type { Context, Next } from "hono";
import { HTTPException } from "hono/http-exception";
import { validateWorkspaceAccess } from "../utils/validate-workspace-access";
import { DOCUMENT_NOT_FOUND, findDocument } from "./service";

/**
 * Resolves `{documentId}`, checks the caller may use its workspace and sets
 * `workspaceId` plus the row. Outsiders get 404. Reads the raw param: route
 * middleware runs before the validators.
 */
export function documentAccess(idKey = "documentId") {
  return async (c: Context, next: Next) => {
    const userId = c.get("userId");
    if (!userId) throw new HTTPException(401, { message: "Unauthorized" });
    const id = c.req.param(idKey);
    const document = id ? await findDocument(id) : null;
    if (!document)
      throw new HTTPException(404, { message: DOCUMENT_NOT_FOUND });
    try {
      await validateWorkspaceAccess(
        userId,
        document.workspaceId,
        c.get("apiKey")?.id,
      );
    } catch (error) {
      if (
        error instanceof HTTPException &&
        (error.status === 403 || error.status === 404)
      ) {
        throw new HTTPException(404, { message: DOCUMENT_NOT_FOUND });
      }
      throw error;
    }
    c.set("workspaceId", document.workspaceId);
    c.set("controlledDocument", document);
    return next();
  };
}

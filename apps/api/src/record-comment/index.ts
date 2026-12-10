import { HTTPException } from "hono/http-exception";
import { assertRecordAccess } from "../app-record/access";
import { requireEntitlement } from "../billing/require-entitlement-middleware";
import { publishEvent } from "../events";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { hasWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import {
  recordCommentDeletedSchema,
  recordCommentListSchema,
  recordCommentSchema,
} from "./response";
import { commentBody, commentParam, recordParam } from "./schema";
import {
  addRecordComment,
  deleteRecordComment,
  editRecordComment,
  listRecordComments,
  loadRecordComment,
  toRecordComment,
} from "./service";

// Comments on app records (tag "Record comments"), mounted under /workspace.
// Reading needs the record type's read permission; writing its update
// permission. Content never goes into events (ids only).

const TAGS = ["Record comments"];
const ERRORS = {
  403: errorResponse(
    "No workspace access, a missing permission, or the record type's app is off (code APP_DISABLED)",
  ),
  404: errorResponse("Unknown record type, record or comment"),
} as const;

type Variables = BaseVariables & { workspaceId: string };

function jsonBody<T>(schema: T) {
  return { required: true, content: { "application/json": { schema } } };
}

const listRoute = createRoute({
  method: "get",
  operationId: "listRecordComments",
  path: "/{workspaceId}/records/{recordType}/{recordId}/comments",
  tags: TAGS,
  summary: "List a record's comments",
  description:
    "The record's comments, oldest first (at most 500). Needs the record type's read permission, the record visible to the caller and the app on.",
  middleware: [workspaceAccess.fromParam()] as const,
  request: { params: recordParam },
  responses: {
    200: jsonResponse("The comments", recordCommentListSchema),
    ...ERRORS,
  },
});

const addRoute = createRoute({
  method: "post",
  operationId: "addRecordComment",
  path: "/{workspaceId}/records/{recordType}/{recordId}/comments",
  tags: TAGS,
  summary: "Comment on a record",
  description:
    "Adds a plain-text comment. Needs the record type's update permission, the record visible to the caller and the app on.",
  middleware: [workspaceAccess.fromParam(), requireEntitlement] as const,
  request: { params: recordParam, body: jsonBody(commentBody) },
  responses: {
    200: jsonResponse("The new comment", recordCommentSchema),
    ...ERRORS,
  },
});

const editRoute = createRoute({
  method: "patch",
  operationId: "editRecordComment",
  path: "/{workspaceId}/records/{recordType}/{recordId}/comments/{commentId}",
  tags: TAGS,
  summary: "Edit a record comment",
  description:
    "Changes the text of the caller's own comment. Needs the record type's update permission and the app on.",
  middleware: [workspaceAccess.fromParam()] as const,
  request: { params: commentParam, body: jsonBody(commentBody) },
  responses: {
    200: jsonResponse("The comment", recordCommentSchema),
    ...ERRORS,
  },
});

const deleteRoute = createRoute({
  method: "delete",
  operationId: "deleteRecordComment",
  path: "/{workspaceId}/records/{recordType}/{recordId}/comments/{commentId}",
  tags: TAGS,
  summary: "Delete a record comment",
  description:
    "Deletes a comment: the author's own, or any comment for someone with the record type's update permission. Needs the record type's read permission and the app on.",
  middleware: [workspaceAccess.fromParam()] as const,
  request: { params: commentParam },
  responses: {
    200: jsonResponse(
      "Whether a comment was deleted",
      recordCommentDeletedSchema,
    ),
    ...ERRORS,
  },
});

const recordComment = apiRouter<Variables>()
  .openapi(listRoute, async (c) => {
    const params = c.req.valid("param");
    const access = await assertRecordAccess(c, { ...params, need: "read" });
    const canComment = await hasWorkspacePermission(
      c,
      access.definition.permissions.update,
    );
    const userId = c.get("userId");
    const rows = await listRecordComments(params);
    return c.json(
      {
        comments: rows.map((row) => toRecordComment(row, userId, canComment)),
        canComment,
      },
      200,
    );
  })
  .openapi(addRoute, async (c) => {
    const params = c.req.valid("param");
    await assertRecordAccess(c, { ...params, need: "update" });
    const userId = c.get("userId");
    const id = await addRecordComment(
      params,
      userId,
      c.req.valid("json").content,
    );
    await publishEvent("record.comment_added", {
      ...params,
      commentId: id,
      userId,
    });
    const row = (await listRecordComments(params)).find(
      (item) => item.id === id,
    );
    if (!row) throw new HTTPException(404, { message: "Comment not found" });
    return c.json(toRecordComment(row, userId, true), 200);
  })
  .openapi(editRoute, async (c) => {
    const { commentId, ...params } = c.req.valid("param");
    await assertRecordAccess(c, { ...params, need: "update" });
    const userId = c.get("userId");
    const existing = await loadRecordComment(params, commentId);
    if (!existing)
      throw new HTTPException(404, { message: "Comment not found" });
    if (existing.userId !== userId) {
      throw new HTTPException(403, {
        message: "Only the author can edit a comment",
      });
    }
    await editRecordComment(params, commentId, c.req.valid("json").content);
    await publishEvent("record.comment_updated", {
      ...params,
      commentId,
      userId,
    });
    const row = (await listRecordComments(params)).find(
      (item) => item.id === commentId,
    );
    if (!row) throw new HTTPException(404, { message: "Comment not found" });
    return c.json(toRecordComment(row, userId, true), 200);
  })
  .openapi(deleteRoute, async (c) => {
    const { commentId, ...params } = c.req.valid("param");
    const access = await assertRecordAccess(c, { ...params, need: "read" });
    const userId = c.get("userId");
    const existing = await loadRecordComment(params, commentId);
    if (!existing)
      throw new HTTPException(404, { message: "Comment not found" });
    const mayModerate = await hasWorkspacePermission(
      c,
      access.definition.permissions.update,
    );
    if (existing.userId !== userId && !mayModerate) {
      throw new HTTPException(403, { message: "Insufficient permissions" });
    }
    const deleted = await deleteRecordComment(params, commentId);
    if (deleted) {
      await publishEvent("record.comment_deleted", {
        ...params,
        commentId,
        userId,
      });
    }
    return c.json({ deleted }, 200);
  });

export default recordComment;

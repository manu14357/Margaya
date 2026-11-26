import type { MiddlewareHandler } from "hono";
import { createRoute, errorResponse, jsonResponse } from "../openapi";
import {
  commentThreadListSchema,
  commentThreadSchema,
  deletedCommentThreadSchema,
  deletedThreadCommentSchema,
} from "./response";
import {
  createThreadBody,
  threadCommentBody,
  threadCommentParam,
  threadParam,
  threadReactionParam,
  threadTargetParam,
  updateThreadBody,
} from "./schema";

// Route definitions for comment threads, built once for pages
// (/api/page/{id}/threads) and once for whiteboards
// (/api/whiteboard/{id}/threads). Threads are internal: public links never
// show them.

type Options = {
  /** "Page" or "Whiteboard", for operation ids. */
  name: "Page" | "Whiteboard";
  tags: string[];
  /** Middleware for reads and for removals checked in the controller. */
  read: MiddlewareHandler[];
  /** Middleware for writes: access, the edit permission, the entitlement. */
  write: MiddlewareHandler[];
  /** The permission names, for descriptions. */
  readPermission: string;
  writePermission: string;
  /** 404 description. */
  notFound: string;
  /** 403 description tail ("or the feature is off"). */
  featureOff: string;
};

function jsonBody<T>(schema: T) {
  return { required: true, content: { "application/json": { schema } } };
}

export function buildThreadRoutes(options: Options) {
  const { name, tags, read, write, readPermission, writePermission } = options;
  const noun = name === "Page" ? "page" : "whiteboard";
  const notFound = errorResponse(options.notFound);
  const threadNotFound = errorResponse(
    `${options.notFound}, or an unknown thread`,
  );
  const commentNotFound = errorResponse(
    `${options.notFound}, or an unknown thread or comment`,
  );
  const forbidden = errorResponse(
    `Missing ${writePermission}, or ${options.featureOff}`,
  );
  const archived = errorResponse(`The ${noun} is archived`);

  const list = createRoute({
    method: "get",
    operationId: `list${name}CommentThreads`,
    path: "/{id}/threads",
    tags,
    summary: `List ${noun} comment threads`,
    description: `Every comment thread on the ${noun}, oldest first, with its comments, reactions and anchor, plus whether the caller may comment. Needs ${readPermission}.`,
    middleware: read,
    request: { params: threadTargetParam },
    responses: {
      200: jsonResponse("The threads", commentThreadListSchema),
      403: errorResponse(`Missing ${readPermission}, or ${options.featureOff}`),
      404: notFound,
    },
  });

  const create = createRoute({
    method: "post",
    operationId: `create${name}CommentThread`,
    path: "/{id}/threads",
    tags,
    summary: `Start a ${noun} comment thread`,
    description:
      name === "Page"
        ? `Start a thread on the page, on a block or on selected text. Works on a locked page, not on an archived one. Mentioned workspace members are notified, the page's watchers hear about it, and the author and those mentioned start watching. Needs ${writePermission}.`
        : `Start a thread on the board, on an element or at a point. Works on a locked board, not on an archived one. Mentioned workspace members are notified. Needs ${writePermission}.`,
    middleware: write,
    request: { params: threadTargetParam, body: jsonBody(createThreadBody) },
    responses: {
      200: jsonResponse("The new thread", commentThreadSchema),
      400: errorResponse(
        "Empty content, more than 20,000 characters, or an anchor that doesn't fit",
      ),
      403: forbidden,
      404: notFound,
      409: errorResponse(`The ${noun} is archived, or has 2,000 threads`),
    },
  });

  const update = createRoute({
    method: "patch",
    operationId: `update${name}CommentThread`,
    path: "/{id}/threads/{threadId}",
    tags,
    summary: `Resolve or reopen a ${noun} comment thread`,
    description: `Resolve (resolved: true) or reopen (false) a thread. Anyone who may comment can. Needs ${writePermission}.`,
    middleware: write,
    request: { params: threadParam, body: jsonBody(updateThreadBody) },
    responses: {
      200: jsonResponse("The thread", commentThreadSchema),
      403: forbidden,
      404: threadNotFound,
      409: archived,
    },
  });

  const remove = createRoute({
    method: "delete",
    operationId: `delete${name}CommentThread`,
    path: "/{id}/threads/{threadId}",
    tags,
    summary: `Delete a ${noun} comment thread`,
    description: `Delete a thread with all its comments: the person who started it (with ${writePermission}), or a moderator.`,
    middleware: read,
    request: { params: threadParam },
    responses: {
      200: jsonResponse("The deleted thread", deletedCommentThreadSchema),
      403: errorResponse(
        `Not the thread's starter or a moderator, or ${options.featureOff}`,
      ),
      404: threadNotFound,
    },
  });

  const reply = createRoute({
    method: "post",
    operationId: `reply${name}CommentThread`,
    path: "/{id}/threads/{threadId}/comments",
    tags,
    summary: `Reply to a ${noun} comment thread`,
    description: `Add a reply. A reply reopens a resolved thread. Mentioned workspace members are notified, and the thread's people hear about it. Needs ${writePermission}.`,
    middleware: write,
    request: { params: threadParam, body: jsonBody(threadCommentBody) },
    responses: {
      200: jsonResponse("The thread", commentThreadSchema),
      400: errorResponse("Empty content, or more than 20,000 characters"),
      403: forbidden,
      404: threadNotFound,
      409: errorResponse(`The ${noun} is archived, or the thread is full`),
    },
  });

  const edit = createRoute({
    method: "put",
    operationId: `update${name}ThreadComment`,
    path: "/{id}/threads/{threadId}/comments/{commentId}",
    tags,
    summary: `Edit a ${noun} thread comment`,
    description:
      "Edit a comment. Only its author may, and not while the target is archived. People newly mentioned are notified.",
    middleware: write,
    request: { params: threadCommentParam, body: jsonBody(threadCommentBody) },
    responses: {
      200: jsonResponse("The thread", commentThreadSchema),
      400: errorResponse("Empty content, or more than 20,000 characters"),
      403: errorResponse(`Not the author, or missing ${writePermission}`),
      404: commentNotFound,
      409: archived,
    },
  });

  const removeComment = createRoute({
    method: "delete",
    operationId: `delete${name}ThreadComment`,
    path: "/{id}/threads/{threadId}/comments/{commentId}",
    tags,
    summary: `Delete a ${noun} thread comment`,
    description: `Delete a reply: its author with ${writePermission}, or a moderator. The first comment goes only with its thread.`,
    middleware: read,
    request: { params: threadCommentParam },
    responses: {
      200: jsonResponse("The deleted comment", deletedThreadCommentSchema),
      403: errorResponse(
        `Not the author or a moderator, or ${options.featureOff}`,
      ),
      404: commentNotFound,
      409: errorResponse("The thread's first comment"),
    },
  });

  const react = createRoute({
    method: "put",
    operationId: `add${name}ThreadCommentReaction`,
    path: "/{id}/threads/{threadId}/comments/{commentId}/reactions/{emoji}",
    tags,
    summary: `React to a ${noun} thread comment`,
    description: `Add the caller's reaction. Idempotent. Needs ${writePermission}.`,
    middleware: write,
    request: { params: threadReactionParam },
    responses: {
      200: jsonResponse("The thread", commentThreadSchema),
      400: errorResponse("Unsupported reaction"),
      403: forbidden,
      404: commentNotFound,
      409: archived,
    },
  });

  const unreact = createRoute({
    method: "delete",
    operationId: `remove${name}ThreadCommentReaction`,
    path: "/{id}/threads/{threadId}/comments/{commentId}/reactions/{emoji}",
    tags,
    summary: `Remove a reaction from a ${noun} thread comment`,
    description: `Remove the caller's reaction. Idempotent. Needs ${readPermission}.`,
    middleware: read,
    request: { params: threadReactionParam },
    responses: {
      200: jsonResponse("The thread", commentThreadSchema),
      400: errorResponse("Unsupported reaction"),
      403: errorResponse(`Missing ${readPermission}, or ${options.featureOff}`),
      404: commentNotFound,
    },
  });

  return {
    list,
    create,
    update,
    remove,
    reply,
    edit,
    removeComment,
    react,
    unreact,
  };
}

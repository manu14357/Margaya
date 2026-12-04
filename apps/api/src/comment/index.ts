import { HTTPException } from "hono/http-exception";
import { activitySchema } from "../activity/response";
import { idempotent } from "../idempotency/middleware";
import {
  apiRouter,
  createRoute,
  errorResponse,
  jsonResponse,
  lookupNotFound,
} from "../openapi";
import {
  MODERATION_MESSAGES,
  publicCommentsOpenForTask,
} from "../publication/moderation";
import {
  hasWorkspacePermission,
  requireWorkspacePermission,
} from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import createComment from "./controllers/create-comment";
import deleteComment from "./controllers/delete-comment";
import getComments, { getCommentPage } from "./controllers/get-comments";
import updateComment from "./controllers/update-comment";
import { commentListSchema, commentPageSchema } from "./response";
import {
  commentPageQuery,
  commentParam,
  createCommentBody,
  taskIdParam,
  updateCommentBody,
} from "./schema";

const getTaskCommentsRoute = createRoute({
  method: "get",
  operationId: "getTaskComments",
  path: "/{taskId}",
  tags: ["Comments"],
  summary: "Get task comments",
  description:
    "Get every comment on a task, oldest first, each with its author's name and avatar. Replies are in the same list: parentId names the top-level comment each one belongs to.",
  middleware: [workspaceAccess.fromTaskId()] as const,
  request: { params: taskIdParam },
  responses: {
    200: jsonResponse("List of comments for the task", commentListSchema),
    403: errorResponse("No access to the task's workspace"),
    404: lookupNotFound("task"),
  },
});

const getTaskCommentPageRoute = createRoute({
  method: "get",
  operationId: "getTaskCommentPage",
  path: "/{taskId}/page",
  tags: ["Comments"],
  summary: "Get a page of task comments",
  description:
    "The same comments as GET /comment/{taskId}, oldest first, one page at a time. Pass nextCursor back as cursor to read on. A reply is always newer than the comment it answers, so reading in order meets each thread's top-level comment first. Prefer this on tasks with long discussions.",
  middleware: [workspaceAccess.fromTaskId()] as const,
  request: { params: taskIdParam, query: commentPageQuery },
  responses: {
    200: jsonResponse("A page of the task's comments", commentPageSchema),
    400: errorResponse("Invalid limit or cursor"),
    403: errorResponse("No access to the task's workspace"),
    404: lookupNotFound("task"),
  },
});

const createTaskCommentRoute = createRoute({
  method: "post",
  operationId: "createTaskComment",
  path: "/{taskId}",
  tags: ["Comments"],
  summary: "Create task comment",
  description:
    "Add a comment to a task, or a reply with parentId. Mentions in the content notify and subscribe the mentioned members, every assignee and subscriber is notified too, and the author (unless the comment is imported with an external author) becomes a subscriber. A reply also notifies the people already in its thread (the top-level comment's author and earlier repliers), and a reply under an AI agent's comment reaches that agent as an @mention would. Returns the stored activity row, which carries no author object -- read the list route for that.",
  middleware: [
    workspaceAccess.fromTaskId(),
    requireWorkspacePermission({ task: ["update"] }),
    idempotent(),
  ] as const,
  request: {
    params: taskIdParam,
    body: {
      required: true,
      content: { "application/json": { schema: createCommentBody } },
    },
  },
  responses: {
    200: jsonResponse("The created comment", activitySchema),
    400: errorResponse(
      "Invalid body, or a public reply to an internal comment",
    ),
    403: errorResponse(
      "No workspace access, missing task:update permission, or external attribution without workspace:manage_settings",
    ),
    404: errorResponse(
      "Unknown task, a task in the trash, or one in a project the caller can't see; or parentId is not a comment on this task",
    ),
    409: errorResponse(
      "Public comments need a published board with comments turned on",
    ),
  },
});

const updateTaskCommentRoute = createRoute({
  method: "put",
  operationId: "updateTaskComment",
  path: "/{id}",
  tags: ["Comments"],
  summary: "Update task comment",
  description: "Edit a comment. Only the comment's author may do this.",
  middleware: [
    workspaceAccess.fromComment(),
    requireWorkspacePermission({ task: ["update"] }),
  ] as const,
  request: {
    params: commentParam,
    body: {
      required: true,
      content: { "application/json": { schema: updateCommentBody } },
    },
  },
  responses: {
    200: jsonResponse("The updated comment", activitySchema),
    400: errorResponse("Invalid body"),
    403: errorResponse("Not the author, or missing task:update permission"),
    404: lookupNotFound("comment"),
  },
});

const deleteTaskCommentRoute = createRoute({
  method: "delete",
  operationId: "deleteTaskComment",
  path: "/{id}",
  tags: ["Comments"],
  summary: "Delete task comment",
  description: "Delete a comment. Only the comment's author may do this.",
  middleware: [
    workspaceAccess.fromComment(),
    requireWorkspacePermission({ task: ["update"] }),
  ] as const,
  request: { params: commentParam },
  responses: {
    200: jsonResponse("The deleted comment", activitySchema),
    403: errorResponse("Not the author, or missing task:update permission"),
    404: lookupNotFound("comment"),
  },
});

const comment = apiRouter()
  .openapi(getTaskCommentsRoute, async (c) =>
    c.json(await getComments(c.req.valid("param").taskId), 200),
  )
  .openapi(getTaskCommentPageRoute, async (c) =>
    c.json(
      await getCommentPage(c.req.valid("param").taskId, c.req.valid("query")),
      200,
    ),
  )
  .openapi(createTaskCommentRoute, async (c) => {
    const { taskId } = c.req.valid("param");
    const {
      content,
      externalUserName,
      externalSource,
      visibility,
      parentId,
      aiAssist,
    } = c.req.valid("json");
    if (visibility === "public" && !(await publicCommentsOpenForTask(taskId))) {
      throw new HTTPException(409, { message: MODERATION_MESSAGES.needsBoard });
    }
    if (
      externalUserName &&
      externalSource &&
      !(await hasWorkspacePermission(c, { workspace: ["manage_settings"] }))
    ) {
      throw new HTTPException(403, {
        message:
          "Importing external authors requires workspace:manage_settings permission",
      });
    }
    // Both or neither: a name without a source would render as an
    // unattributed impersonation of a real account.
    const external =
      externalUserName && externalSource
        ? { userName: externalUserName, source: externalSource }
        : undefined;
    return c.json(
      await createComment(taskId, c.get("userId"), content, external, {
        visibility: visibility ?? "internal",
        parentId,
        aiAssist,
      }),
      200,
    );
  })
  .openapi(updateTaskCommentRoute, async (c) => {
    const { id } = c.req.valid("param");
    const { content, aiAssist } = c.req.valid("json");
    return c.json(
      await updateComment(c.get("userId"), id, content, { aiAssist }),
      200,
    );
  })
  .openapi(deleteTaskCommentRoute, async (c) =>
    c.json(await deleteComment(c.get("userId"), c.req.valid("param").id), 200),
  );

export default comment;

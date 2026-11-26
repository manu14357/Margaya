import type { Context } from "hono";
import { requireEntitlement } from "../billing/require-entitlement-middleware";
import { apiRouter } from "../openapi";
import { pageCallerOf } from "../page/controllers/shared";
import { pageRoute } from "../page/middleware";
import { whiteboardRoute } from "../whiteboard/middleware";
import { whiteboardCallerOf } from "../whiteboard/shared";
import { pageThreadTarget } from "./page-target";
import { buildThreadRoutes } from "./routes";
import {
  createThread,
  deleteThread,
  deleteThreadComment,
  listThreads,
  replyToThread,
  setThreadReaction,
  setThreadResolved,
  type ThreadTarget,
  updateThreadComment,
} from "./store";
import { whiteboardThreadTarget } from "./whiteboard-target";
import "../notification/whiteboard-comments";

// Comment threads (C3), mounted under /api/page and /api/whiteboard.

export const pageThreadRoutes = buildThreadRoutes({
  name: "Page",
  tags: ["Pages"],
  read: [...pageRoute("read")],
  write: [...pageRoute("update"), requireEntitlement],
  readPermission: "page:read",
  writePermission: "page:update",
  notFound: "Unknown page, or another user's private page",
  featureOff: "the Pages feature is turned off for the page's project",
});

export const whiteboardThreadRoutes = buildThreadRoutes({
  name: "Whiteboard",
  tags: ["Whiteboards"],
  read: [...whiteboardRoute("read")],
  write: [...whiteboardRoute("update"), requireEntitlement],
  readPermission: "whiteboard:read",
  writePermission: "whiteboard:update",
  notFound:
    "Unknown whiteboard, one in the trash, or one in a project the caller can't see",
  featureOff: "the Whiteboards feature is turned off for the board's project",
});

function threadRouter(
  routes: ReturnType<typeof buildThreadRoutes>,
  targetOf: (c: Context, id: string) => Promise<ThreadTarget>,
) {
  return apiRouter()
    .openapi(routes.list, async (c) =>
      c.json(
        await listThreads(await targetOf(c, c.req.valid("param").id)),
        200,
      ),
    )
    .openapi(routes.create, async (c) =>
      c.json(
        await createThread(
          await targetOf(c, c.req.valid("param").id),
          c.req.valid("json"),
        ),
        200,
      ),
    )
    .openapi(routes.update, async (c) => {
      const { id, threadId } = c.req.valid("param");
      return c.json(
        await setThreadResolved(
          await targetOf(c, id),
          threadId,
          c.req.valid("json").resolved,
        ),
        200,
      );
    })
    .openapi(routes.remove, async (c) => {
      const { id, threadId } = c.req.valid("param");
      return c.json(await deleteThread(await targetOf(c, id), threadId), 200);
    })
    .openapi(routes.reply, async (c) => {
      const { id, threadId } = c.req.valid("param");
      return c.json(
        await replyToThread(
          await targetOf(c, id),
          threadId,
          c.req.valid("json").content,
        ),
        200,
      );
    })
    .openapi(routes.edit, async (c) => {
      const { id, threadId, commentId } = c.req.valid("param");
      return c.json(
        await updateThreadComment(
          await targetOf(c, id),
          threadId,
          commentId,
          c.req.valid("json").content,
        ),
        200,
      );
    })
    .openapi(routes.removeComment, async (c) => {
      const { id, threadId, commentId } = c.req.valid("param");
      return c.json(
        await deleteThreadComment(await targetOf(c, id), threadId, commentId),
        200,
      );
    })
    .openapi(routes.react, async (c) => {
      const { id, threadId, commentId, emoji } = c.req.valid("param");
      return c.json(
        await setThreadReaction(
          await targetOf(c, id),
          threadId,
          commentId,
          emoji,
          true,
        ),
        200,
      );
    })
    .openapi(routes.unreact, async (c) => {
      const { id, threadId, commentId, emoji } = c.req.valid("param");
      return c.json(
        await setThreadReaction(
          await targetOf(c, id),
          threadId,
          commentId,
          emoji,
          false,
        ),
        200,
      );
    });
}

export const pageThreads = threadRouter(pageThreadRoutes, async (c, id) =>
  pageThreadTarget(id, await pageCallerOf(c)),
);

export const whiteboardThreads = threadRouter(
  whiteboardThreadRoutes,
  async (c, id) => whiteboardThreadTarget(id, await whiteboardCallerOf(c)),
);

import { requireEntitlement } from "../billing/require-entitlement-middleware";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
  z,
} from "../openapi";
import { pageAccess, requirePagesFeatureForPage } from "../page/middleware";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { ensurePageCanvas, getPageCanvas, setPageViewMode } from "./canvas";

// /api/page-canvas: a page's canvas (see canvas.ts). Content stays in the
// page's and the board's own documents; these routes only link them and
// remember how each person last viewed the page.

const TAGS = ["Pages"];
const NOT_FOUND =
  "Unknown page, one in the trash, a private page of someone else, or one in a project the caller can't see";

const pageCanvasParam = z.object({
  pageId: z.string().min(1).max(64).openapi({ example: "pg_123" }),
});

const viewMode = z.enum(["page", "canvas"]).openapi({
  description: "How the page shows: as the page, or as its canvas.",
});

const pageCanvasSchema = z
  .object({
    pageId: z.string(),
    whiteboardId: z.string().nullable().openapi({
      description:
        "The page's canvas board; null until someone opens the page as a canvas, or when the caller can't read boards here.",
    }),
    mode: viewMode.openapi({
      description: "How the caller last viewed this page (page by default).",
    }),
    available: z.boolean().openapi({
      description:
        "The project has Whiteboards on and the caller has whiteboard:read, so the page can show as a canvas.",
    }),
    canCreate: z.boolean().openapi({
      description:
        "There is no canvas yet and the caller may create it: whiteboard:create and the right to edit the page.",
    }),
  })
  .openapi("PageCanvas");

const ensuredPageCanvasSchema = z
  .object({
    whiteboardId: z.string(),
    created: z.boolean().openapi({
      description: "Whether this call created the canvas.",
    }),
  })
  .openapi("EnsuredPageCanvas");

const pageViewModeBody = z.object({ mode: viewMode }).strict();
const pageViewModeSchema = z.object({ mode: viewMode }).openapi("PageViewMode");

function pageRead() {
  return [
    pageAccess("pageId"),
    requireWorkspacePermission({ page: ["read"] }),
    requirePagesFeatureForPage,
  ] as const;
}

const getPageCanvasRoute = createRoute({
  method: "get",
  operationId: "getPageCanvas",
  path: "/{pageId}",
  tags: TAGS,
  summary: "Get a page's canvas",
  description:
    "Whether the page can show as a canvas, the id of its canvas board when it has one, and how the caller last viewed it. Needs page:read.",
  middleware: [...pageRead()] as const,
  request: { params: pageCanvasParam },
  responses: {
    200: jsonResponse("The page's canvas", pageCanvasSchema),
    403: errorResponse("Missing page:read, or Pages is off for the project"),
    404: errorResponse(NOT_FOUND),
  },
});

const ensurePageCanvasRoute = createRoute({
  method: "post",
  operationId: "ensurePageCanvas",
  path: "/{pageId}",
  tags: TAGS,
  summary: "Open a page as a canvas",
  description:
    "Returns the page's canvas board, creating it (titled after the page, holding a live note of the page's content) the first time. Creating needs whiteboard:create and the right to edit the page; opening an existing canvas needs whiteboard:read. Concurrent calls return the same board. The board counts toward the project's board limit and is left out of board lists.",
  middleware: [...pageRead(), requireEntitlement] as const,
  request: { params: pageCanvasParam },
  responses: {
    200: jsonResponse("The page's canvas board", ensuredPageCanvasSchema),
    403: errorResponse(
      "Missing page:read or whiteboard:read, the caller may not create the canvas, or Pages or Whiteboards is off for the project",
    ),
    404: errorResponse(NOT_FOUND),
    409: errorResponse("The project has reached its board limit"),
  },
});

const setPageViewModeRoute = createRoute({
  method: "put",
  operationId: "setPageViewMode",
  path: "/{pageId}/mode",
  tags: TAGS,
  summary: "Remember how a page is viewed",
  description:
    "Stores whether the caller views the page as the page or as its canvas, so it opens the same way next time on any device. Needs page:read.",
  middleware: [...pageRead()] as const,
  request: {
    params: pageCanvasParam,
    body: {
      required: true,
      content: { "application/json": { schema: pageViewModeBody } },
    },
  },
  responses: {
    200: jsonResponse("The stored mode", pageViewModeSchema),
    400: errorResponse("Invalid body"),
    403: errorResponse("Missing page:read, or Pages is off for the project"),
    404: errorResponse(NOT_FOUND),
  },
});

type PageCanvasVariables = BaseVariables & {
  workspaceId: string;
  projectId: string | null;
};

const pageCanvas = apiRouter<PageCanvasVariables>()
  .openapi(getPageCanvasRoute, async (c) =>
    c.json(await getPageCanvas(c, c.req.valid("param").pageId), 200),
  )
  .openapi(ensurePageCanvasRoute, async (c) =>
    c.json(await ensurePageCanvas(c, c.req.valid("param").pageId), 200),
  )
  .openapi(setPageViewModeRoute, async (c) =>
    c.json(
      await setPageViewMode(
        c,
        c.req.valid("param").pageId,
        c.req.valid("json").mode,
      ),
      200,
    ),
  );

export default pageCanvas;

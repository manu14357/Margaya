import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { pageCallerOf } from "../page/controllers/shared";
import { requestHiddenProjectIds } from "../project/visibility";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { pageCollectionAccess } from "./access";
import {
  createPageCollection,
  deletePageCollection,
  listPageCollections,
  resolvePageCollection,
  updatePageCollection,
} from "./controllers";
import {
  deletedPageCollectionSchema,
  pageCollectionListSchema,
  pageCollectionPagesSchema,
  pageCollectionSchema,
} from "./response";
import {
  createPageCollectionBody,
  pageCollectionParam,
  updatePageCollectionBody,
  workspaceCollectionsParam,
} from "./schema";
import "./subscribers";

// Personal page collections: saved page lists across a workspace's projects,
// shown in the owner's Pages sidebar. Another person's collection answers 404.

const TAGS = ["Page collections"];
const NOT_FOUND = "Unknown collection, or one that belongs to someone else";

function jsonBody<T>(schema: T) {
  return { required: true, content: { "application/json": { schema } } };
}

const byIdMiddleware = [
  pageCollectionAccess(),
  requireWorkspacePermission({ page: ["read"] }),
] as const;

const listPageCollectionsRoute = createRoute({
  method: "get",
  operationId: "listPageCollections",
  path: "/workspace/{workspaceId}",
  tags: TAGS,
  summary: "List my page collections",
  description:
    "The caller's own collections in the workspace, in sidebar order.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ page: ["read"] }),
  ] as const,
  request: { params: workspaceCollectionsParam },
  responses: {
    200: jsonResponse("The collections", pageCollectionListSchema),
    403: errorResponse("No workspace access, or missing page:read"),
  },
});

const createPageCollectionRoute = createRoute({
  method: "post",
  operationId: "createPageCollection",
  path: "/workspace/{workspaceId}",
  tags: TAGS,
  summary: "Create page collection",
  description:
    "Create a personal collection from rules (tags, owner, project, updated date) and pages added or left out by hand. At most 100 per person and workspace.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ page: ["read"] }),
  ] as const,
  request: {
    params: workspaceCollectionsParam,
    body: jsonBody(createPageCollectionBody),
  },
  responses: {
    200: jsonResponse("The new collection", pageCollectionSchema),
    400: errorResponse("Invalid body"),
    403: errorResponse("No workspace access, or missing page:read"),
    409: errorResponse("The caller has 100 collections in the workspace"),
  },
});

const getPageCollectionPagesRoute = createRoute({
  method: "get",
  operationId: "getPageCollectionPages",
  path: "/{id}/pages",
  tags: TAGS,
  summary: "Get a collection's pages",
  description:
    "The collection and the pages it holds for the caller right now: up to 200 visible, non-archived pages matching its rules or added by hand, minus the ones left out, most recently updated first.",
  middleware: [...byIdMiddleware] as const,
  request: { params: pageCollectionParam },
  responses: {
    200: jsonResponse(
      "The collection and its pages",
      pageCollectionPagesSchema,
    ),
    403: errorResponse("Missing page:read"),
    404: errorResponse(NOT_FOUND),
  },
});

const updatePageCollectionRoute = createRoute({
  method: "patch",
  operationId: "updatePageCollection",
  path: "/{id}",
  tags: TAGS,
  summary: "Update page collection",
  description:
    "Rename it, replace its rules, or replace the pages added or left out by hand. A page added by hand leaves the left-out list and the other way round.",
  middleware: [...byIdMiddleware] as const,
  request: {
    params: pageCollectionParam,
    body: jsonBody(updatePageCollectionBody),
  },
  responses: {
    200: jsonResponse("The collection", pageCollectionSchema),
    400: errorResponse("Invalid or empty body"),
    403: errorResponse("Missing page:read"),
    404: errorResponse(NOT_FOUND),
  },
});

const deletePageCollectionRoute = createRoute({
  method: "delete",
  operationId: "deletePageCollection",
  path: "/{id}",
  tags: TAGS,
  summary: "Delete page collection",
  description: "Delete the collection. Its pages are not touched.",
  middleware: [...byIdMiddleware] as const,
  request: { params: pageCollectionParam },
  responses: {
    200: jsonResponse("The deleted collection", deletedPageCollectionSchema),
    403: errorResponse("Missing page:read"),
    404: errorResponse(NOT_FOUND),
  },
});

type CollectionVariables = BaseVariables & { workspaceId: string };

const pageCollection = apiRouter<CollectionVariables>()
  .openapi(listPageCollectionsRoute, async (c) =>
    c.json(
      await listPageCollections(
        c.req.valid("param").workspaceId,
        c.get("userId"),
      ),
      200,
    ),
  )
  .openapi(createPageCollectionRoute, async (c) =>
    c.json(
      await createPageCollection({
        workspaceId: c.req.valid("param").workspaceId,
        userId: c.get("userId"),
        input: c.req.valid("json"),
      }),
      200,
    ),
  )
  .openapi(getPageCollectionPagesRoute, async (c) => {
    const [caller, hidden] = await Promise.all([
      pageCallerOf(c),
      requestHiddenProjectIds(c),
    ]);
    return c.json(
      await resolvePageCollection({
        collectionId: c.req.valid("param").id,
        caller,
        hidden,
      }),
      200,
    );
  })
  .openapi(updatePageCollectionRoute, async (c) =>
    c.json(
      await updatePageCollection(c.req.valid("param").id, c.req.valid("json")),
      200,
    ),
  )
  .openapi(deletePageCollectionRoute, async (c) =>
    c.json(await deletePageCollection(c.req.valid("param").id), 200),
  );

export default pageCollection;

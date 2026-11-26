import { requireEntitlement } from "../billing/require-entitlement-middleware";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { pageCallerOf } from "../page/controllers/shared";
import { pageAccess, requirePagesFeatureForPage } from "../page/middleware";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { pageTagAccess } from "./access";
import {
  createPageTag,
  deletePageTag,
  listPageTags,
  setPageTag,
  updatePageTag,
} from "./controllers";
import {
  deletedPageTagSchema,
  pageTagIdsSchema,
  pageTagListSchema,
  pageTagSchema,
} from "./response";
import {
  createPageTagBody,
  pageTagAssignmentParam,
  pageTagParam,
  updatePageTagBody,
  workspaceTagsParam,
} from "./schema";
import "./subscribers";

// Workspace-wide page tags: the tag list and manager, and tagging a page.

const TAGS = ["Page tags"];
const TAG_NOT_FOUND =
  "Unknown tag, or one in a workspace the caller can't reach";
const PAGE_NOT_FOUND = "Unknown page, or another user's private page";

function jsonBody<T>(schema: T) {
  return { required: true, content: { "application/json": { schema } } };
}

const listPageTagsRoute = createRoute({
  method: "get",
  operationId: "listPageTags",
  path: "/workspace/{workspaceId}",
  tags: TAGS,
  summary: "List page tags",
  description:
    "Every page tag of the workspace, ordered by name. Tags are shared by all projects of the workspace.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ page: ["read"] }),
  ] as const,
  request: { params: workspaceTagsParam },
  responses: {
    200: jsonResponse("The tags", pageTagListSchema),
    403: errorResponse("No workspace access, or missing page:read"),
  },
});

const createPageTagRoute = createRoute({
  method: "post",
  operationId: "createPageTag",
  path: "/workspace/{workspaceId}",
  tags: TAGS,
  summary: "Create page tag",
  description:
    "Create a workspace page tag. Names are unique in the workspace ignoring case; at most 500 tags per workspace.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ page: ["update"] }),
    requireEntitlement,
  ] as const,
  request: { params: workspaceTagsParam, body: jsonBody(createPageTagBody) },
  responses: {
    200: jsonResponse("The new tag", pageTagSchema),
    400: errorResponse("Invalid body"),
    403: errorResponse("No workspace access, or missing page:update"),
    409: errorResponse(
      "A tag with this name exists, or the workspace has 500 tags",
    ),
  },
});

const updatePageTagRoute = createRoute({
  method: "patch",
  operationId: "updatePageTag",
  path: "/{id}",
  tags: TAGS,
  summary: "Update page tag",
  description:
    "Rename or recolor a tag. Every page carrying it shows the change at once.",
  middleware: [
    pageTagAccess(),
    requireWorkspacePermission({ page: ["update"] }),
    requireEntitlement,
  ] as const,
  request: { params: pageTagParam, body: jsonBody(updatePageTagBody) },
  responses: {
    200: jsonResponse("The tag", pageTagSchema),
    400: errorResponse("Invalid body, or neither name nor color"),
    403: errorResponse("Missing page:update"),
    404: errorResponse(TAG_NOT_FOUND),
    409: errorResponse("A tag with this name already exists"),
  },
});

const deletePageTagRoute = createRoute({
  method: "delete",
  operationId: "deletePageTag",
  path: "/{id}",
  tags: TAGS,
  summary: "Delete page tag",
  description:
    "Delete a tag. It is removed from every page and every collection rule in the workspace. Needs page:delete (admins).",
  middleware: [
    pageTagAccess(),
    requireWorkspacePermission({ page: ["delete"] }),
  ] as const,
  request: { params: pageTagParam },
  responses: {
    200: jsonResponse("The deleted tag", deletedPageTagSchema),
    403: errorResponse("Missing page:delete"),
    404: errorResponse(TAG_NOT_FOUND),
  },
});

const pageTagMiddleware = [
  pageAccess("pageId"),
  requireWorkspacePermission({ page: ["update"] }),
  requirePagesFeatureForPage,
] as const;

const addPageTagRoute = createRoute({
  method: "put",
  operationId: "addPageTag",
  path: "/page/{pageId}/{tagId}",
  tags: TAGS,
  summary: "Tag a page",
  description:
    "Add one workspace tag to the page (idempotent). Needs canEdit on the page; at most 20 tags per page.",
  middleware: [...pageTagMiddleware, requireEntitlement] as const,
  request: { params: pageTagAssignmentParam },
  responses: {
    200: jsonResponse("The page's tags", pageTagIdsSchema),
    403: errorResponse(
      "Missing page:update, the page is not editable by the caller, or the Pages feature is off",
    ),
    404: errorResponse(`${PAGE_NOT_FOUND}, or an unknown tag`),
    409: errorResponse("The page is locked or archived, or has 20 tags"),
  },
});

const removePageTagRoute = createRoute({
  method: "delete",
  operationId: "removePageTag",
  path: "/page/{pageId}/{tagId}",
  tags: TAGS,
  summary: "Untag a page",
  description: "Remove one tag from the page (idempotent). Needs canEdit.",
  middleware: [...pageTagMiddleware] as const,
  request: { params: pageTagAssignmentParam },
  responses: {
    200: jsonResponse("The page's tags", pageTagIdsSchema),
    403: errorResponse(
      "Missing page:update, the page is not editable by the caller, or the Pages feature is off",
    ),
    404: errorResponse(PAGE_NOT_FOUND),
    409: errorResponse("The page is locked or archived"),
  },
});

type PageTagVariables = BaseVariables & {
  workspaceId: string;
  projectId: string | null;
};

// Literal paths (/workspace/..., /page/...) are registered before /{id}.
const pageTag = apiRouter<PageTagVariables>()
  .openapi(listPageTagsRoute, async (c) =>
    c.json(await listPageTags(c.req.valid("param").workspaceId), 200),
  )
  .openapi(createPageTagRoute, async (c) =>
    c.json(
      await createPageTag({
        workspaceId: c.req.valid("param").workspaceId,
        ...c.req.valid("json"),
        userId: c.get("userId"),
      }),
      200,
    ),
  )
  .openapi(addPageTagRoute, async (c) => {
    const { pageId, tagId } = c.req.valid("param");
    return c.json(
      await setPageTag({
        pageId,
        tagId,
        present: true,
        caller: await pageCallerOf(c),
      }),
      200,
    );
  })
  .openapi(removePageTagRoute, async (c) => {
    const { pageId, tagId } = c.req.valid("param");
    return c.json(
      await setPageTag({
        pageId,
        tagId,
        present: false,
        caller: await pageCallerOf(c),
      }),
      200,
    );
  })
  .openapi(updatePageTagRoute, async (c) =>
    c.json(
      await updatePageTag({
        tagId: c.req.valid("param").id,
        ...c.req.valid("json"),
        userId: c.get("userId"),
      }),
      200,
    ),
  )
  .openapi(deletePageTagRoute, async (c) =>
    c.json(
      await deletePageTag({
        tagId: c.req.valid("param").id,
        userId: c.get("userId"),
      }),
      200,
    ),
  );

export default pageTag;

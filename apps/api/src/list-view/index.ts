import { and, eq, inArray } from "drizzle-orm";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { internalApi } from "../ai-build/dispatch";
import db from "../database";
import { controlledDocumentTable } from "../database/schema";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { hasWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { appDisabledError, isWorkspaceAppEnabled } from "../workspace-app/gate";
import { bulkField, bulkValue, runBulkUpdate } from "./bulk";
import { isListKey, LISTS, type ListKey } from "./lists";
import {
  bulkUpdateResultSchema,
  listViewSchema,
  listViewsSchema,
} from "./response";
import {
  bulkUpdateBody,
  createViewBody,
  listQuery,
  updateViewBody,
  viewParam,
  workspaceParam,
} from "./schema";
import {
  createView,
  deleteView,
  listViews,
  loadVisible,
  updateView,
  type ViewCaller,
} from "./service";

// Saved views and bulk "change one field" for the app lists (lists.ts).
// The right to use them is the list's own: its read right for views, its
// update right for a bulk change, with one of its apps on.

const TAGS = ["List views"];
const json = <Schema>(schema: Schema) => ({
  required: true,
  content: { "application/json": { schema } },
});
const access = () => [workspaceAccess.fromParam()];
const denied = errorResponse(
  "No workspace access, the list's right is missing, or its app is off",
);

const listViewsRoute = createRoute({
  method: "get",
  operationId: "listListViews",
  path: "/{workspaceId}",
  tags: TAGS,
  summary: "List saved list views",
  description:
    "The caller's own views of one app list plus the views shared with the workspace, by name. Needs the list's read right (for example purchase_order:read) and one of its apps on.",
  middleware: access(),
  request: { params: workspaceParam, query: listQuery },
  responses: {
    200: jsonResponse("The views", listViewsSchema),
    403: denied,
  },
});

const createViewRoute = createRoute({
  method: "post",
  operationId: "createListView",
  path: "/{workspaceId}",
  tags: TAGS,
  summary: "Save a list view",
  description:
    "Saves the list's current filters, sort and hidden columns under a name, private unless shared. Sharing needs workspace:manage_settings. At most 50 views per person per list.",
  middleware: access(),
  request: { params: workspaceParam, body: json(createViewBody) },
  responses: {
    200: jsonResponse("The view", listViewSchema),
    400: errorResponse("An invalid field, or too many views"),
    403: denied,
  },
});

const updateViewRoute = createRoute({
  method: "patch",
  operationId: "updateListView",
  path: "/{workspaceId}/{viewId}",
  tags: TAGS,
  summary: "Change a list view",
  description:
    "Renames a view, replaces its filters or columns, or shares or unshares it. The owner changes a private view; a shared one, and sharing, needs workspace:manage_settings.",
  middleware: access(),
  request: { params: viewParam, body: json(updateViewBody) },
  responses: {
    200: jsonResponse("The view", listViewSchema),
    400: errorResponse("An invalid field"),
    403: denied,
    404: errorResponse("Unknown view, or another person's private view"),
  },
});

const deleteViewRoute = createRoute({
  method: "delete",
  operationId: "deleteListView",
  path: "/{workspaceId}/{viewId}",
  tags: TAGS,
  summary: "Delete a list view",
  description:
    "The owner deletes their own view; a shared view of someone else needs workspace:manage_settings.",
  middleware: access(),
  request: { params: viewParam },
  responses: {
    204: { description: "Deleted" },
    403: denied,
    404: errorResponse("Unknown view, or another person's private view"),
  },
});

const bulkUpdateRoute = createRoute({
  method: "post",
  operationId: "bulkUpdateListRows",
  path: "/{workspaceId}/bulk-update",
  tags: TAGS,
  summary: "Change one field on chosen rows",
  description:
    "Sets one field to one value on up to 100 records of a list. Each row goes through that record's own update route as the caller, with its permission, project, state and app checks, history and events; a refused row is reported with its reason and the others still change. Never money fields. Needs the list's update right.",
  middleware: access(),
  request: { params: workspaceParam, body: json(bulkUpdateBody) },
  responses: {
    200: jsonResponse("What happened to each row", bulkUpdateResultSchema),
    400: errorResponse("Not a bulk field of the list, or an invalid value"),
    403: denied,
  },
});

type Variables = BaseVariables & { workspaceId: string };

/** 403 unless the caller has the list's right and one of its apps is on. */
async function assertList(c: Context, list: ListKey, need: "read" | "update") {
  const definition = LISTS[list];
  if (!(await hasWorkspacePermission(c, definition[need]))) {
    throw new HTTPException(403, {
      message: `Missing ${Object.entries(definition[need])
        .map(([resource, actions]) => `${resource}:${actions.join(",")}`)
        .join(" ")}`,
    });
  }
  const workspaceId = c.get("workspaceId") as string;
  const on = await Promise.all(
    definition.apps.map((app) => isWorkspaceAppEnabled(workspaceId, app)),
  );
  const [first] = definition.apps;
  if (!on.includes(true) && first) throw appDisabledError(first);
}

async function callerOf(c: Context): Promise<ViewCaller> {
  return {
    workspaceId: c.get("workspaceId") as string,
    userId: c.get("userId") as string,
    canShare: await hasWorkspacePermission(c, {
      workspace: ["manage_settings"],
    }),
  };
}

/** A document's route has no workspace in its path: keep to this one. */
async function documentsIn(workspaceId: string, ids: readonly string[]) {
  const rows = await db
    .select({ id: controlledDocumentTable.id })
    .from(controlledDocumentTable)
    .where(
      and(
        eq(controlledDocumentTable.workspaceId, workspaceId),
        inArray(controlledDocumentTable.id, [...ids]),
      ),
    );
  return new Set(rows.map((row) => row.id));
}

/** A view is changed only by people who can still read its list. */
async function assertViewList(c: Context, viewId: string) {
  const row = await loadVisible(await callerOf(c), viewId);
  if (isListKey(row.list)) await assertList(c, row.list, "read");
}

// The literal /bulk-update is registered before /{viewId}.
const listView = apiRouter<Variables>()
  .openapi(bulkUpdateRoute, async (c) => {
    const body = c.req.valid("json");
    const plan = bulkField(body.list, body.field);
    const value = bulkValue(plan, body.value);
    await assertList(c, body.list, "update");
    const workspaceId = c.get("workspaceId");
    const results = await runBulkUpdate({
      api: internalApi(c),
      workspaceId,
      plan,
      value,
      ids: body.ids,
      known:
        body.list === "controlled-documents"
          ? await documentsIn(workspaceId, body.ids)
          : undefined,
    });
    const updated = results.filter((row) => row.ok).length;
    return c.json({ updated, failed: results.length - updated, results }, 200);
  })
  .openapi(listViewsRoute, async (c) => {
    const { list } = c.req.valid("query");
    await assertList(c, list, "read");
    const caller = await callerOf(c);
    return c.json(
      { views: await listViews(caller, list), canShare: caller.canShare },
      200,
    );
  })
  .openapi(createViewRoute, async (c) => {
    const body = c.req.valid("json");
    await assertList(c, body.list, "read");
    return c.json(await createView(await callerOf(c), body), 200);
  })
  .openapi(updateViewRoute, async (c) => {
    const { viewId } = c.req.valid("param");
    await assertViewList(c, viewId);
    return c.json(
      await updateView(await callerOf(c), viewId, c.req.valid("json")),
      200,
    );
  })
  .openapi(deleteViewRoute, async (c) => {
    await assertViewList(c, c.req.valid("param").viewId);
    await deleteView(await callerOf(c), c.req.valid("param").viewId);
    return c.body(null, 204);
  });

export default listView;

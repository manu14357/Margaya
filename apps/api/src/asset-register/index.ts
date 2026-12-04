import { HTTPException } from "hono/http-exception";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { requireProjectFeature } from "../project/features";
import { hiddenFromUserAndKey } from "../project/visibility";
import {
  hasWorkspacePermission,
  requireWorkspacePermission,
} from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { registerItemAccess } from "./access";
import { exportItemsCsv, importItems, MAX_IMPORT_BYTES } from "./csv";
import { itemHistory, linkedItemsOf, loadTaskRef, setTaskItems } from "./links";
import { ensureReportLinks } from "./report-links";
import "./subscribers";
import { boundedRequestBody } from "../utils/bounded-request-body";
import {
  assetDetailSchema,
  assetHistorySchema,
  assetListSchema,
  assetSchema,
  importResultSchema,
  reportLinksSchema,
  taskAssetsSchema,
} from "./response";
import {
  createItemBody,
  importItemsBody,
  itemIdParam,
  listItemsQuery,
  reportLinksBody,
  setTaskItemsBody,
  taskIdParam,
  updateItemBody,
  workspaceIdParam,
} from "./schema";
import {
  childrenOf,
  createItem,
  deleteItem,
  type ItemRow,
  listItems,
  pathOf,
  updateItem,
  withVisibleProjects,
} from "./service";

// The asset and location register (tag "Assets and locations"): a workspace
// list of things tasks point at. A register, not a maintenance or inventory
// system of record: it keeps no quantities, costs, meters or parts.

const TAGS = ["Assets and locations"];
const NOT_FOUND =
  "Asset or location not found, or not in a workspace you can reach";

type Variables = BaseVariables & {
  workspaceId: string;
  projectId?: string;
  registerItem: ItemRow;
};

const listRoute = createRoute({
  method: "get",
  operationId: "listAssets",
  path: "/workspace/{workspaceId}",
  tags: TAGS,
  summary: "List assets and locations",
  description:
    "The workspace's register, sorted by kind and name, with each item's open linked tasks counted over the projects the caller can see. Needs asset:read.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ asset: ["read"] }),
  ] as const,
  request: { params: workspaceIdParam, query: listItemsQuery },
  responses: {
    200: jsonResponse("The matching items", assetListSchema),
    403: errorResponse("No workspace access, or missing asset:read"),
  },
});

const exportRoute = createRoute({
  method: "get",
  operationId: "exportAssets",
  path: "/workspace/{workspaceId}/export",
  tags: TAGS,
  summary: "Export assets and locations as CSV",
  description:
    "Every item as a CSV attachment (UTF-8 with a byte-order mark) in the import's columns (code, name, kind, parent_code, status, external_ref, external_url, notes) plus properties. Needs asset:read.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ asset: ["read"] }),
  ] as const,
  request: { params: workspaceIdParam },
  responses: {
    200: {
      description: "The CSV file",
      content: { "text/csv": { schema: { type: "string" as const } } },
    },
    403: errorResponse("No workspace access, or missing asset:read"),
  },
});

const importRoute = createRoute({
  method: "post",
  operationId: "importAssets",
  path: "/workspace/{workspaceId}/import",
  tags: TAGS,
  summary: "Import assets and locations from CSV",
  description:
    "Adds a row whose code is new and updates the item whose code matches (columns the file leaves out keep their values). The whole file is checked first; while any row has a problem nothing is written, and the answer lists the problems by row. Needs asset:create, and asset:update to change existing items.",
  middleware: [
    workspaceAccess.fromParam(),
    boundedRequestBody(MAX_IMPORT_BYTES * 2 + 4096),
    requireWorkspacePermission({ asset: ["create"] }),
  ] as const,
  request: {
    params: workspaceIdParam,
    body: {
      required: true,
      content: { "application/json": { schema: importItemsBody } },
    },
  },
  responses: {
    200: jsonResponse("What was, or would be, written", importResultSchema),
    403: errorResponse("No workspace access, or missing asset:create"),
    413: errorResponse("The file is larger than 1 MB"),
  },
});

const createItemRoute = createRoute({
  method: "post",
  operationId: "createAsset",
  path: "/",
  tags: TAGS,
  summary: "Add an asset or location",
  description: "Adds an item to the workspace's register. Needs asset:create.",
  middleware: [
    workspaceAccess.fromBody(),
    requireWorkspacePermission({ asset: ["create"] }),
  ] as const,
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: createItemBody } },
    },
  },
  responses: {
    200: jsonResponse("The new item", assetSchema),
    400: errorResponse("An invalid field, parent or project"),
    403: errorResponse("No workspace access, or missing asset:create"),
    409: errorResponse("Another item already uses the code"),
  },
});

const reportLinksRoute = createRoute({
  method: "post",
  operationId: "createAssetReportLinks",
  path: "/report-links",
  tags: TAGS,
  summary: "Make report-a-problem links",
  description:
    "For each asset, a prefilled link of the project's request form that carries the asset: a request sent through it is linked to the asset, whatever the sender changes. An existing link for the same asset and project is reused. For QR labels. Needs asset:read and project:share, and the project's Intake feature.",
  middleware: [
    workspaceAccess.fromProject("projectId", {
      notFoundMessage: "Project not found",
    }),
    requireWorkspacePermission({ asset: ["read"], project: ["share"] }),
    requireProjectFeature("intake", {
      resolveProjectId: async (c) => c.get("projectId") ?? null,
    }),
  ] as const,
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: reportLinksBody } },
    },
  },
  responses: {
    200: jsonResponse("One link per asset", reportLinksSchema),
    400: errorResponse(
      "An asset isn't offered in the project, or too many links",
    ),
    403: errorResponse(
      "No workspace access, missing asset:read or project:share, or Intake is off",
    ),
    404: errorResponse("Project, asset or request form not found"),
  },
});

const getTaskItemsRoute = createRoute({
  method: "get",
  operationId: "getTaskAssets",
  path: "/task/{taskId}",
  tags: TAGS,
  summary: "Get a task's assets and locations",
  description: "The items linked to a task. Needs asset:read.",
  middleware: [
    workspaceAccess.fromTaskId(),
    requireWorkspacePermission({ asset: ["read"] }),
  ] as const,
  request: { params: taskIdParam },
  responses: {
    200: jsonResponse("The linked items", taskAssetsSchema),
    403: errorResponse("No workspace access, or missing asset:read"),
    404: errorResponse("Task not found"),
  },
});

const setTaskItemsRoute = createRoute({
  method: "put",
  operationId: "setTaskAssets",
  path: "/task/{taskId}",
  tags: TAGS,
  summary: "Set a task's assets and locations",
  description:
    "Replaces the items linked to a task (at most 20). Items must be in the task's workspace and offered in its project. Needs task:update and asset:update.",
  middleware: [
    workspaceAccess.fromTaskId(),
    requireWorkspacePermission({ task: ["update"], asset: ["update"] }),
  ] as const,
  request: {
    params: taskIdParam,
    body: {
      required: true,
      content: { "application/json": { schema: setTaskItemsBody } },
    },
  },
  responses: {
    200: jsonResponse("The linked items", taskAssetsSchema),
    400: errorResponse(
      "An item isn't in the workspace or offered in the project",
    ),
    403: errorResponse(
      "No workspace access, missing task:update or asset:update, or the task is locked",
    ),
    404: errorResponse("Task not found"),
  },
});

const getItemRoute = createRoute({
  method: "get",
  operationId: "getRegisterAsset",
  path: "/{id}",
  tags: TAGS,
  summary: "Get an asset or location",
  description:
    "The item, the locations holding it and the items directly inside it. Needs asset:read.",
  middleware: [
    registerItemAccess(),
    requireWorkspacePermission({ asset: ["read"] }),
  ] as const,
  request: { params: itemIdParam },
  responses: {
    200: jsonResponse("The item", assetDetailSchema),
    403: errorResponse("Missing asset:read"),
    404: errorResponse(NOT_FOUND),
  },
});

const historyRoute = createRoute({
  method: "get",
  operationId: "getAssetHistory",
  path: "/{id}/history",
  tags: TAGS,
  summary: "Get an asset's tasks, inspections and requests",
  description:
    "Linked tasks (open first), inspections run on them and intake requests linked to the item, from projects the caller can see. Requests are listed only with intake:read. Needs asset:read.",
  middleware: [
    registerItemAccess(),
    requireWorkspacePermission({ asset: ["read"] }),
  ] as const,
  request: { params: itemIdParam },
  responses: {
    200: jsonResponse("The item's history", assetHistorySchema),
    403: errorResponse("Missing asset:read"),
    404: errorResponse(NOT_FOUND),
  },
});

const updateItemRoute = createRoute({
  method: "patch",
  operationId: "updateAsset",
  path: "/{id}",
  tags: TAGS,
  summary: "Update an asset or location",
  description:
    "Changes the fields sent. A location that holds items can't become an asset. Needs asset:update.",
  middleware: [
    registerItemAccess(),
    requireWorkspacePermission({ asset: ["update"] }),
  ] as const,
  request: {
    params: itemIdParam,
    body: {
      required: true,
      content: { "application/json": { schema: updateItemBody } },
    },
  },
  responses: {
    200: jsonResponse("The updated item", assetSchema),
    400: errorResponse("An invalid field, parent or project"),
    403: errorResponse("Missing asset:update"),
    404: errorResponse(NOT_FOUND),
    409: errorResponse("Another item already uses the code"),
  },
});

const deleteItemRoute = createRoute({
  method: "delete",
  operationId: "deleteAsset",
  path: "/{id}",
  tags: TAGS,
  summary: "Delete an asset or location",
  description:
    "Deletes the item and its task links and report-a-problem links; linked tasks stay, and items inside a deleted location move to the top level. Needs asset:delete.",
  middleware: [
    registerItemAccess(),
    requireWorkspacePermission({ asset: ["delete"] }),
  ] as const,
  request: { params: itemIdParam },
  responses: {
    200: jsonResponse(
      "The deleted item's id",
      assetSchema.pick({ id: true }).openapi("DeletedAsset"),
    ),
    403: errorResponse("Missing asset:delete"),
    404: errorResponse(NOT_FOUND),
  },
});

async function hiddenFor(
  c: { get(key: "userId"): string },
  workspaceId: string,
) {
  return hiddenFromUserAndKey(c.get("userId"), workspaceId);
}

const assetRegister = apiRouter<Variables>()
  .openapi(listRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const hidden = await hiddenFor(c, workspaceId);
    const result = await listItems(workspaceId, c.req.valid("query"), hidden);
    return c.json(
      {
        ...result,
        items: result.items.map((item) => withVisibleProjects(item, hidden)),
      },
      200,
    );
  })
  .openapi(exportRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const date = new Date().toISOString().slice(0, 10);
    return new Response(await exportItemsCsv(workspaceId), {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="assets-and-locations-${date}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  })
  .openapi(importRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const body = c.req.valid("json");
    return c.json(
      await importItems({
        workspaceId,
        userId: c.get("userId"),
        csv: body.csv,
        dryRun: body.dryRun ?? false,
        canUpdate: await hasWorkspacePermission(c, { asset: ["update"] }),
      }),
      200,
    );
  })
  .openapi(createItemRoute, async (c) => {
    const { workspaceId, ...input } = c.req.valid("json");
    const hidden = await hiddenFor(c, workspaceId);
    const item = await createItem(workspaceId, c.get("userId"), input, hidden);
    return c.json(withVisibleProjects(item, hidden), 200);
  })
  .openapi(reportLinksRoute, async (c) => {
    const body = c.req.valid("json");
    return c.json(
      await ensureReportLinks({
        projectId: body.projectId,
        workspaceId: c.get("workspaceId"),
        userId: c.get("userId"),
        itemIds: body.assetIds,
      }),
      200,
    );
  })
  .openapi(getTaskItemsRoute, async (c) => {
    const { taskId } = c.req.valid("param");
    return c.json({ items: await linkedItemsOf(taskId) }, 200);
  })
  .openapi(setTaskItemsRoute, async (c) => {
    const { taskId } = c.req.valid("param");
    const task = await loadTaskRef(taskId);
    if (!task) throw new HTTPException(404, { message: "Task not found" });
    const result = await setTaskItems(
      task,
      c.req.valid("json").assetIds,
      c.get("userId"),
    );
    return c.json({ items: result.items }, 200);
  })
  .openapi(getItemRoute, async (c) => {
    const item = c.get("registerItem");
    const [path, children, hidden] = await Promise.all([
      pathOf(item),
      childrenOf(item),
      hiddenFor(c, item.workspaceId),
    ]);
    return c.json(
      { ...withVisibleProjects(item, hidden), path, children },
      200,
    );
  })
  .openapi(historyRoute, async (c) => {
    const item = c.get("registerItem");
    return c.json(
      await itemHistory(item, await hiddenFor(c, item.workspaceId), {
        includeRequests: await hasWorkspacePermission(c, {
          intake: ["read"],
        }),
      }),
      200,
    );
  })
  .openapi(updateItemRoute, async (c) => {
    const item = c.get("registerItem");
    const hidden = await hiddenFor(c, item.workspaceId);
    const updated = await updateItem(
      item,
      c.get("userId"),
      c.req.valid("json"),
      hidden,
    );
    return c.json(withVisibleProjects(updated, hidden), 200);
  })
  .openapi(deleteItemRoute, async (c) =>
    c.json(await deleteItem(c.get("registerItem"), c.get("userId")), 200),
  );

export default assetRegister;

import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import {
  requestHiddenProjectIds,
  requestHiddenTaskProjectIds,
} from "../project/visibility";
import { memberRole } from "../record-file/service";
import { recordImportBody, recordImportReportSchema } from "../record-import";
import {
  createMissingField,
  missingLookupsSchema,
} from "../record-import/missing";
import { boundedRequestBody } from "../utils/bounded-request-body";
import { preflightResponses } from "../utils/posting";
import {
  hasWorkspacePermission,
  requireWorkspacePermission,
} from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { rowAccess } from "./access";
import {
  type CategoryRow,
  createCategory,
  deleteCategory,
  listCategories,
  loadCategory,
  updateCategory,
} from "./categories";
import { importItems } from "./csv";
import {
  bulkUpdateItems,
  CATEGORY_NOT_FOUND,
  createItem,
  deleteItem,
  familyRevisions,
  ITEM_NOT_FOUND,
  type ItemRow,
  itemDetail,
  listItems,
  loadItem,
  updateItem,
} from "./items";
import { withPictures } from "./pictures";
import { requireItemsApp } from "./platform";
import { renumberItem, renumberItemBody } from "./renumber";
import {
  bulkUpdateResultSchema,
  createdRevisionSchema,
  deletedCategorySchema,
  deletedItemSchema,
  itemCategoryListSchema,
  itemCategorySchema,
  itemDetailSchema,
  itemListSchema,
  itemRevisionListSchema,
  itemSettingsSchema,
  itemTasksSchema,
  supersessionSchema,
  taskItemsSchema,
  useInBomsResultSchema,
} from "./response";
import { createItemRevision, obsoleteItem, releaseItem } from "./revisions";
import {
  bulkUpdateItemsBody,
  categoryIdParam,
  createCategoryBody,
  createItemBody,
  createRevisionBody,
  itemIdParam,
  listCategoriesQuery,
  listItemsQuery,
  obsoleteItemBody,
  releaseItemBody,
  setSupersessionBody,
  setTaskItemsBody,
  taskIdParam,
  updateCategoryBody,
  updateItemBody,
  updateSettingsBody,
  useInBomsBody,
  workspaceIdParam,
} from "./schema";
import { getItemSettings, updateItemSettings } from "./settings";
import {
  clearSupersession,
  predecessorsOf,
  setSupersession,
  supersessionOf,
} from "./supersession";
import {
  itemTasks,
  loadTaskRef,
  setTaskItems,
  taskItemsOf,
} from "./task-items";
import { MAX_IMPORT_BYTES } from "./types";
import { outdatedUses, useRevisionInBoms } from "./use-in-boms";
import "./records";
import "./subscribers";

// The Items app, mounted at /api/items (tag "Items"). Every route needs the
// app on (403 APP_DISABLED otherwise) and an item permission: item:read to
// read, item:create/update/delete to write, item_settings:manage for
// categories and settings, item_method:release to release or obsolete a
// revision. No response carries a cost or price.

const itemImportBody = recordImportBody
  .extend({ createMissing: createMissingField })
  .openapi("ItemImportRequest");
const itemImportReportSchema = recordImportReportSchema
  .extend({ missing: missingLookupsSchema })
  .openapi("ItemImportReport");

const TAGS = ["Items"];
const app = requireItemsApp();
const APP_OFF = "the Items app is off in this workspace";

type Variables = BaseVariables & {
  workspaceId: string;
  projectId?: string;
  item: ItemRow;
  category: CategoryRow;
};

const itemAccess = rowAccess("item", loadItem, ITEM_NOT_FOUND, "itemId");
const categoryAccess = rowAccess(
  "category",
  loadCategory,
  CATEGORY_NOT_FOUND,
  "categoryId",
);

const fromWorkspace = (permission: Record<string, string[]>) => [
  workspaceAccess.fromParam(),
  requireWorkspacePermission(permission),
  app,
];
const fromItem = (permission: Record<string, string[]>) => [
  itemAccess,
  requireWorkspacePermission(permission),
  app,
];

// --- items ------------------------------------------------------------------

const listItemsRoute = createRoute({
  method: "get",
  operationId: "listItems",
  path: "/workspace/{workspaceId}",
  tags: TAGS,
  summary: "List items",
  description:
    "The current revision of each item, ordered by number, 50 a page by default. Filters: text (number, name, external reference), kind, category, supply, revision status and active state. Needs item:read.",
  middleware: fromWorkspace({ item: ["read"] }),
  request: { params: workspaceIdParam, query: listItemsQuery },
  responses: {
    200: jsonResponse("A page of items", itemListSchema),
    400: errorResponse("An invalid filter or cursor"),
    403: errorResponse(`No workspace access, missing item:read, or ${APP_OFF}`),
  },
});

const createItemRoute = createRoute({
  method: "post",
  operationId: "createItem",
  path: "/workspace/{workspaceId}",
  tags: TAGS,
  summary: "Create an item",
  description:
    "Adds an item as a draft initial revision. The number comes from the item sequence unless one is typed; a category fills the defaults left out. Tracking is none or quantity. Needs item:create.",
  middleware: fromWorkspace({ item: ["create"] }),
  request: {
    params: workspaceIdParam,
    body: {
      required: true,
      content: { "application/json": { schema: createItemBody } },
    },
  },
  responses: {
    200: jsonResponse("The new item", itemDetailSchema),
    400: errorResponse(
      "An invalid field, unit or category, or a missing number",
    ),
    403: errorResponse(`Missing item:create, or ${APP_OFF}`),
    409: errorResponse("The number is taken for this kind"),
  },
});

const bulkUpdateRoute = createRoute({
  method: "post",
  operationId: "bulkUpdateItems",
  path: "/workspace/{workspaceId}/bulk-update",
  tags: TAGS,
  summary: "Update several items at once",
  description:
    "Sets the category, supply, tracking or active state on up to 200 items in one transaction, with the rules of a single edit; one refusal and nothing is written. Needs item:update.",
  middleware: fromWorkspace({ item: ["update"] }),
  request: {
    params: workspaceIdParam,
    body: {
      required: true,
      content: { "application/json": { schema: bulkUpdateItemsBody } },
    },
  },
  responses: {
    200: jsonResponse("How many items changed", bulkUpdateResultSchema),
    400: errorResponse("An item outside the workspace, or an invalid field"),
    403: errorResponse(`Missing item:update, or ${APP_OFF}`),
    ...preflightResponses,
  },
});

const importItemsRoute = createRoute({
  method: "post",
  operationId: "importItems",
  path: "/workspace/{workspaceId}/import",
  tags: TAGS,
  summary: "Import items from CSV",
  description:
    "Columns as the list export: number, revision, kind, name, description, unit, supply, tracking, category, status, active, external_ref, external_url. A matching number, kind and revision updates that item; a new number adds one. The whole file is checked first and nothing is written while any row has a problem; dryRun only reports. Units and categories the file names that don't exist are listed as missing; with createMissing they are made first (units need workspace:manage_settings, categories item_settings:manage). Needs item:create and item:update.",
  middleware: [
    workspaceAccess.fromParam(),
    boundedRequestBody(MAX_IMPORT_BYTES * 2 + 4096),
    requireWorkspacePermission({ item: ["create", "update"] }),
    app,
  ] as const,
  request: {
    params: workspaceIdParam,
    body: {
      required: true,
      content: { "application/json": { schema: itemImportBody } },
    },
  },
  responses: {
    200: jsonResponse("What was, or would be, written", itemImportReportSchema),
    403: errorResponse(`Missing item:create or item:update, or ${APP_OFF}`),
    413: errorResponse("The file is too large"),
  },
});

const getItemRoute = createRoute({
  method: "get",
  operationId: "getItem",
  path: "/item/{itemId}",
  tags: TAGS,
  summary: "Get an item",
  description:
    "One revision of an item with its properties, its revisions, how many tasks use it and the revision actions its state allows. Needs item:read.",
  middleware: fromItem({ item: ["read"] }),
  request: { params: itemIdParam },
  responses: {
    200: jsonResponse("The item", itemDetailSchema),
    403: errorResponse(`Missing item:read, or ${APP_OFF}`),
    404: errorResponse(ITEM_NOT_FOUND),
  },
});

const updateItemRoute = createRoute({
  method: "patch",
  operationId: "updateItem",
  path: "/item/{itemId}",
  tags: TAGS,
  summary: "Update an item",
  description:
    "Changes the fields sent. Number and kind never change. On a released or obsolete revision, unit, supply and tracking follow release control: off allows, warn answers 409 until acknowledged, enforce answers 422. A new supply moves the lines of draft bills of materials to the matching line type; a new unit is refused (422, naming them) while active or draft bills of materials use the item, and turning the item off warns while they do. Needs item:update.",
  middleware: fromItem({ item: ["update"] }),
  request: {
    params: itemIdParam,
    body: {
      required: true,
      content: { "application/json": { schema: updateItemBody } },
    },
  },
  responses: {
    200: jsonResponse("The item", itemDetailSchema),
    400: errorResponse("An invalid field, unit or category"),
    403: errorResponse(`Missing item:update, or ${APP_OFF}`),
    404: errorResponse(ITEM_NOT_FOUND),
    ...preflightResponses,
  },
});

const deleteItemRoute = createRoute({
  method: "delete",
  operationId: "deleteItem",
  path: "/item/{itemId}",
  tags: TAGS,
  summary: "Delete an item revision",
  description:
    "Deletes one draft or obsolete revision that no task or bill of materials uses. A released revision is refused; mark it obsolete instead. Needs item:delete.",
  middleware: fromItem({ item: ["delete"] }),
  request: { params: itemIdParam },
  responses: {
    200: jsonResponse("The item was deleted", deletedItemSchema),
    403: errorResponse(`Missing item:delete, or ${APP_OFF}`),
    404: errorResponse(ITEM_NOT_FOUND),
    409: errorResponse("The item is in use, or released"),
  },
});

const listRevisionsRoute = createRoute({
  method: "get",
  operationId: "listItemRevisions",
  path: "/item/{itemId}/revisions",
  tags: TAGS,
  summary: "List an item's revisions",
  description:
    "Every revision of the item's number and kind, newest first. Needs item:read.",
  middleware: fromItem({ item: ["read"] }),
  request: { params: itemIdParam },
  responses: {
    200: jsonResponse("The revisions", itemRevisionListSchema),
    403: errorResponse(`Missing item:read, or ${APP_OFF}`),
    404: errorResponse(ITEM_NOT_FOUND),
  },
});

const createRevisionRoute = createRoute({
  method: "post",
  operationId: "createItemRevision",
  path: "/item/{itemId}/revisions",
  tags: TAGS,
  summary: "Create a revision",
  description:
    "Copies this revision into a new draft revision (next label unless one is given), with a draft copy of its method and its 3D model files and picture, in one transaction. Other files stay with their revision. The current revision stays current until the new one is released. Needs item:create.",
  middleware: fromItem({ item: ["create"] }),
  request: {
    params: itemIdParam,
    body: {
      required: false,
      content: { "application/json": { schema: createRevisionBody } },
    },
  },
  responses: {
    200: jsonResponse("The new revision", createdRevisionSchema),
    400: errorResponse("An invalid revision label"),
    403: errorResponse(`Missing item:create, or ${APP_OFF}`),
    404: errorResponse(ITEM_NOT_FOUND),
    409: errorResponse("The label is taken"),
  },
});

const releaseRoute = createRoute({
  method: "post",
  operationId: "releaseItem",
  path: "/item/{itemId}/release",
  tags: TAGS,
  summary: "Release a revision",
  description:
    "Releases a draft (or brings back an obsolete) revision: it becomes active and the current revision of its number. With useInBoms, bills of materials that use an older revision move to it in the same step. A made item without an active method warns first. Parts drafted by a change request are released by that change. Needs item_method:release.",
  middleware: fromItem({ item: ["read"], item_method: ["release"] }),
  request: {
    params: itemIdParam,
    body: {
      required: false,
      content: { "application/json": { schema: releaseItemBody } },
    },
  },
  responses: {
    200: jsonResponse("The released revision", itemDetailSchema),
    403: errorResponse(`Missing item_method:release, or ${APP_OFF}`),
    404: errorResponse(ITEM_NOT_FOUND),
    ...preflightResponses,
  },
});

const obsoleteRoute = createRoute({
  method: "post",
  operationId: "obsoleteItem",
  path: "/item/{itemId}/obsolete",
  tags: TAGS,
  summary: "Mark a revision obsolete",
  description:
    "Marks a released revision obsolete. It keeps its links; new use of it warns. While active or draft bills of materials still use it, the answer is a warning to acknowledge. Release it again to bring it back. Needs item_method:release.",
  middleware: fromItem({ item: ["read"], item_method: ["release"] }),
  request: {
    params: itemIdParam,
    body: {
      required: false,
      content: { "application/json": { schema: obsoleteItemBody } },
    },
  },
  responses: {
    200: jsonResponse("The obsolete revision", itemDetailSchema),
    403: errorResponse(`Missing item_method:release, or ${APP_OFF}`),
    404: errorResponse(ITEM_NOT_FOUND),
    ...preflightResponses,
  },
});

const useInBomsRoute = createRoute({
  method: "post",
  operationId: "useItemRevisionInBoms",
  path: "/item/{itemId}/use-in-boms",
  tags: TAGS,
  summary: "Use a revision in bills of materials",
  description:
    "Moves active and draft bills of materials that use another revision of this number to this one, the current released revision. Answers 409 with the count until acknowledged. Drafts of change requests, released items under enforced release control and lines counted in another unit are left alone. Needs item_method:release.",
  middleware: fromItem({ item: ["read"], item_method: ["release"] }),
  request: {
    params: itemIdParam,
    body: {
      required: false,
      content: { "application/json": { schema: useInBomsBody } },
    },
  },
  responses: {
    200: jsonResponse("What changed", useInBomsResultSchema),
    403: errorResponse(`Missing item_method:release, or ${APP_OFF}`),
    404: errorResponse(ITEM_NOT_FOUND),
    ...preflightResponses,
  },
});

const itemTasksRoute = createRoute({
  method: "get",
  operationId: "listItemTasks",
  path: "/item/{itemId}/tasks",
  tags: TAGS,
  summary: "List the tasks that use an item",
  description:
    "Tasks linked to this revision, newest first, leaving out projects the caller can't see. Needs item:read.",
  middleware: fromItem({ item: ["read"] }),
  request: { params: itemIdParam },
  responses: {
    200: jsonResponse("The tasks", itemTasksSchema),
    403: errorResponse(`Missing item:read, or ${APP_OFF}`),
    404: errorResponse(ITEM_NOT_FOUND),
  },
});

const renumberItemRoute = createRoute({
  method: "post",
  operationId: "renumberItem",
  path: "/item/{itemId}/renumber",
  tags: TAGS,
  summary: "Give an item a new number",
  description:
    "Changes the part number of the item and all its revisions in one step, and writes it in each revision's history. Records point at the item, so they follow; papers already printed keep the old number. Refused when another item of the same kind has the number, or while a change request in review or approved owns a revision. Needs item:update.",
  middleware: fromItem({ item: ["update"] }),
  request: {
    params: itemIdParam,
    body: {
      required: true,
      content: { "application/json": { schema: renumberItemBody } },
    },
  },
  responses: {
    200: jsonResponse("The item, renumbered", itemDetailSchema),
    400: errorResponse("An empty or too long number"),
    403: errorResponse(`Missing item:update, or ${APP_OFF}`),
    404: errorResponse(ITEM_NOT_FOUND),
    409: errorResponse(
      "Another item of this kind uses the number, or a change request holds a revision",
    ),
  },
});

const getSupersessionRoute = createRoute({
  method: "get",
  operationId: "getItemSupersession",
  path: "/item/{itemId}/supersession",
  tags: TAGS,
  summary: "Get an item's supersession",
  description:
    "What supersedes this item's number (or null), and which items it supersedes. Needs item:read.",
  middleware: fromItem({ item: ["read"] }),
  request: { params: itemIdParam },
  responses: {
    200: jsonResponse("The supersession", supersessionSchema),
    403: errorResponse(`Missing item:read, or ${APP_OFF}`),
    404: errorResponse(ITEM_NOT_FOUND),
  },
});

const setSupersessionRoute = createRoute({
  method: "put",
  operationId: "setItemSupersession",
  path: "/item/{itemId}/supersession",
  tags: TAGS,
  summary: "Set an item's supersession",
  description:
    "Sets what supersedes this item's number, replacing any earlier one. Every mode but consume_first needs a discontinuation date and every mode but no_stock a successor; loops and chains over 10 steps are refused. Needs item:update.",
  middleware: fromItem({ item: ["update"] }),
  request: {
    params: itemIdParam,
    body: {
      required: true,
      content: { "application/json": { schema: setSupersessionBody } },
    },
  },
  responses: {
    200: jsonResponse("The supersession", supersessionSchema),
    400: errorResponse("A missing date or successor, a loop, or a long chain"),
    403: errorResponse(`Missing item:update, or ${APP_OFF}`),
    404: errorResponse(ITEM_NOT_FOUND),
  },
});

const clearSupersessionRoute = createRoute({
  method: "delete",
  operationId: "clearItemSupersession",
  path: "/item/{itemId}/supersession",
  tags: TAGS,
  summary: "Clear an item's supersession",
  description:
    "Removes the supersession of this item's number. Needs item:update.",
  middleware: fromItem({ item: ["update"] }),
  request: { params: itemIdParam },
  responses: {
    200: jsonResponse("The supersession, now empty", supersessionSchema),
    403: errorResponse(`Missing item:update, or ${APP_OFF}`),
    404: errorResponse("Item not found, or no supersession"),
  },
});

// --- categories ---------------------------------------------------------------

const listCategoriesRoute = createRoute({
  method: "get",
  operationId: "listItemCategories",
  path: "/workspace/{workspaceId}/categories",
  tags: TAGS,
  summary: "List item categories",
  description:
    "Categories by name, with their defaults and how many items use them. Needs item:read.",
  middleware: fromWorkspace({ item: ["read"] }),
  request: { params: workspaceIdParam, query: listCategoriesQuery },
  responses: {
    200: jsonResponse("The categories", itemCategoryListSchema),
    403: errorResponse(`Missing item:read, or ${APP_OFF}`),
  },
});

const createCategoryRoute = createRoute({
  method: "post",
  operationId: "createItemCategory",
  path: "/workspace/{workspaceId}/categories",
  tags: TAGS,
  summary: "Add an item category",
  description:
    "Adds a category with optional defaults for new items. Needs item_settings:manage.",
  middleware: fromWorkspace({ item_settings: ["manage"] }),
  request: {
    params: workspaceIdParam,
    body: {
      required: true,
      content: { "application/json": { schema: createCategoryBody } },
    },
  },
  responses: {
    200: jsonResponse("The new category", itemCategorySchema),
    400: errorResponse("An invalid field or unit"),
    403: errorResponse(`Missing item_settings:manage, or ${APP_OFF}`),
    409: errorResponse("The name is taken"),
  },
});

const updateCategoryRoute = createRoute({
  method: "patch",
  operationId: "updateItemCategory",
  path: "/category/{categoryId}",
  tags: TAGS,
  summary: "Update an item category",
  description:
    "Renames, archives or changes the defaults of a category; items keep their values. Needs item_settings:manage.",
  middleware: [
    categoryAccess,
    requireWorkspacePermission({ item_settings: ["manage"] }),
    app,
  ] as const,
  request: {
    params: categoryIdParam,
    body: {
      required: true,
      content: { "application/json": { schema: updateCategoryBody } },
    },
  },
  responses: {
    200: jsonResponse("The category", itemCategorySchema),
    400: errorResponse("An invalid field or unit"),
    403: errorResponse(`Missing item_settings:manage, or ${APP_OFF}`),
    404: errorResponse(CATEGORY_NOT_FOUND),
    409: errorResponse("The name is taken"),
  },
});

const deleteCategoryRoute = createRoute({
  method: "delete",
  operationId: "deleteItemCategory",
  path: "/category/{categoryId}",
  tags: TAGS,
  summary: "Delete an item category",
  description:
    "Deletes the category; its items keep everything but the category. Needs item_settings:manage.",
  middleware: [
    categoryAccess,
    requireWorkspacePermission({ item_settings: ["manage"] }),
    app,
  ] as const,
  request: { params: categoryIdParam },
  responses: {
    200: jsonResponse("The category was deleted", deletedCategorySchema),
    403: errorResponse(`Missing item_settings:manage, or ${APP_OFF}`),
    404: errorResponse(CATEGORY_NOT_FOUND),
  },
});

// --- settings -------------------------------------------------------------

const getSettingsRoute = createRoute({
  method: "get",
  operationId: "getItemSettings",
  path: "/workspace/{workspaceId}/settings",
  tags: TAGS,
  summary: "Get the Items settings",
  description: "Release control and number mode. Needs item:read.",
  middleware: fromWorkspace({ item: ["read"] }),
  request: { params: workspaceIdParam },
  responses: {
    200: jsonResponse("The settings", itemSettingsSchema),
    403: errorResponse(`Missing item:read, or ${APP_OFF}`),
  },
});

const updateSettingsRoute = createRoute({
  method: "patch",
  operationId: "updateItemSettings",
  path: "/workspace/{workspaceId}/settings",
  tags: TAGS,
  summary: "Update the Items settings",
  description:
    "Sets release control and number mode. Needs item_settings:manage.",
  middleware: fromWorkspace({ item_settings: ["manage"] }),
  request: {
    params: workspaceIdParam,
    body: {
      required: true,
      content: { "application/json": { schema: updateSettingsBody } },
    },
  },
  responses: {
    200: jsonResponse("The settings", itemSettingsSchema),
    403: errorResponse(`Missing item_settings:manage, or ${APP_OFF}`),
  },
});

// --- task side --------------------------------------------------------------

const getTaskItemsRoute = createRoute({
  method: "get",
  operationId: "getTaskItems",
  path: "/task/{taskId}",
  tags: TAGS,
  summary: "Get a task's items",
  description:
    "Items the task produces, uses or mentions, with quantities. Needs access to the task and item:read.",
  middleware: [
    workspaceAccess.fromTaskId(),
    requireWorkspacePermission({ item: ["read"] }),
    app,
  ] as const,
  request: { params: taskIdParam },
  responses: {
    200: jsonResponse("The task's items", taskItemsSchema),
    403: errorResponse(`Missing item:read, or ${APP_OFF}`),
    404: errorResponse("Task not found"),
  },
});

const setTaskItemsRoute = createRoute({
  method: "put",
  operationId: "setTaskItems",
  path: "/task/{taskId}",
  tags: TAGS,
  summary: "Set a task's items",
  description:
    "Replaces the task's item links (at most 50) in the order sent. New links are refused for inactive items and parts of unreleased change requests, and warn for obsolete, unreleased or superseded items until acknowledged. Needs task:update and item:read.",
  middleware: [
    workspaceAccess.fromTaskId(),
    requireWorkspacePermission({ task: ["update"], item: ["read"] }),
    app,
  ] as const,
  request: {
    params: taskIdParam,
    body: {
      required: true,
      content: { "application/json": { schema: setTaskItemsBody } },
    },
  },
  responses: {
    200: jsonResponse("The task's items", taskItemsSchema),
    400: errorResponse(
      "An item or unit outside the workspace, or a bad quantity",
    ),
    403: errorResponse(
      `Missing task:update or item:read, the task is locked, or ${APP_OFF}`,
    ),
    404: errorResponse("Task not found"),
    ...preflightResponses,
  },
});

async function taskOr404(taskId: string) {
  const task = await loadTaskRef(taskId);
  if (!task) throw new HTTPException(404, { message: "Task not found" });
  return task;
}

async function supersessionView(item: ItemRow) {
  const [supersession, supersedes] = await Promise.all([
    supersessionOf(item),
    predecessorsOf(item),
  ]);
  return { supersession, supersedes };
}

/** The item's detail, counting only tasks the caller can see. */
async function detailFor(c: Context, item: ItemRow) {
  const { releaseControl } = await getItemSettings(item.workspaceId);
  const [hidden, outdated] = await Promise.all([
    requestHiddenProjectIds(c),
    outdatedUses(db, item, releaseControl, {
      forRelease: item.revisionStatus !== "released",
    }),
  ]);
  const [detail] = await withPictures(
    item.workspaceId,
    [await itemDetail(item, hidden, outdated.movable.length)],
    await memberRole(c.get("userId"), item.workspaceId),
  );
  if (!detail) throw new HTTPException(404, { message: ITEM_NOT_FOUND });
  return detail;
}

const items = apiRouter<Variables>()
  .openapi(listItemsRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const query = c.req.valid("query");
    const [page, role] = await Promise.all([
      listItems(workspaceId, {
        ...query,
        allRevisions: query.allRevisions === "true",
      }),
      memberRole(c.get("userId"), workspaceId),
    ]);
    return c.json(
      { ...page, items: await withPictures(workspaceId, page.items, role) },
      200,
    );
  })
  .openapi(createItemRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const body = c.req.valid("json");
    const row = await createItem({
      ...body,
      workspaceId,
      userId: c.get("userId"),
    });
    return c.json(await detailFor(c, row), 200);
  })
  .openapi(bulkUpdateRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const { itemIds, acknowledgedWarnings, ...patch } = c.req.valid("json");
    return c.json(
      await bulkUpdateItems({
        workspaceId,
        userId: c.get("userId"),
        itemIds,
        patch,
        acknowledgedWarnings,
      }),
      200,
    );
  })
  .openapi(importItemsRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const body = c.req.valid("json");
    return c.json(
      await importItems({
        workspaceId,
        userId: c.get("userId"),
        csv: body.csv,
        dryRun: body.dryRun,
        createMissing: body.createMissing,
        allowed: {
          unit: await hasWorkspacePermission(c, {
            workspace: ["manage_settings"],
          }),
          category: await hasWorkspacePermission(c, {
            item_settings: ["manage"],
          }),
        },
      }),
      200,
    );
  })
  .openapi(listCategoriesRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const { includeArchived } = c.req.valid("query");
    return c.json(
      {
        categories: await listCategories(
          workspaceId,
          includeArchived === "true",
        ),
      },
      200,
    );
  })
  .openapi(createCategoryRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    return c.json(
      await createCategory({
        workspaceId,
        userId: c.get("userId"),
        fields: c.req.valid("json"),
      }),
      200,
    );
  })
  .openapi(updateCategoryRoute, async (c) =>
    c.json(
      await updateCategory({
        category: c.get("category"),
        userId: c.get("userId"),
        fields: c.req.valid("json"),
      }),
      200,
    ),
  )
  .openapi(deleteCategoryRoute, async (c) =>
    c.json(await deleteCategory(c.get("category"), c.get("userId")), 200),
  )
  .openapi(getSettingsRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    return c.json(await getItemSettings(workspaceId), 200);
  })
  .openapi(updateSettingsRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    return c.json(
      await updateItemSettings({
        workspaceId,
        userId: c.get("userId"),
        update: c.req.valid("json"),
      }),
      200,
    );
  })
  .openapi(getItemRoute, async (c) =>
    c.json(await detailFor(c, c.get("item")), 200),
  )
  .openapi(updateItemRoute, async (c) => {
    const { acknowledgedWarnings, readAt, ...patch } = c.req.valid("json");
    const row = await updateItem({
      readAt,
      item: c.get("item"),
      userId: c.get("userId"),
      patch,
      acknowledgedWarnings,
    });
    return c.json(await detailFor(c, row), 200);
  })
  .openapi(deleteItemRoute, async (c) =>
    c.json(await deleteItem(c.get("item"), c.get("userId")), 200),
  )
  .openapi(listRevisionsRoute, async (c) => {
    const rows = await familyRevisions(c.get("item"));
    return c.json(
      {
        revisions: rows.map((row) => ({
          id: row.id,
          revision: row.revision,
          revisionStatus: row.revisionStatus,
          isCurrentRevision: row.isCurrentRevision,
          active: row.active,
          fromChange: Boolean(row.createdByChangeId),
          createdAt: row.createdAt,
          releasedAt: row.releasedAt,
        })),
      },
      200,
    );
  })
  .openapi(createRevisionRoute, async (c) => {
    // The body is optional: no body takes the next label.
    const revision = c.req.valid("json")?.revision ?? null;
    const result = await createItemRevision({
      item: c.get("item"),
      userId: c.get("userId"),
      revision,
    });
    return c.json(
      { item: await detailFor(c, result.item), methodId: result.methodId },
      200,
    );
  })
  .openapi(releaseRoute, async (c) => {
    const body = c.req.valid("json");
    const row = await releaseItem({
      item: c.get("item"),
      userId: c.get("userId"),
      acknowledgedWarnings: body?.acknowledgedWarnings,
      useInBoms: body?.useInBoms,
    });
    return c.json(await detailFor(c, row), 200);
  })
  .openapi(obsoleteRoute, async (c) => {
    const row = await obsoleteItem({
      item: c.get("item"),
      userId: c.get("userId"),
      acknowledgedWarnings: c.req.valid("json")?.acknowledgedWarnings,
    });
    return c.json(await detailFor(c, row), 200);
  })
  .openapi(useInBomsRoute, async (c) =>
    c.json(
      await useRevisionInBoms({
        item: c.get("item"),
        userId: c.get("userId"),
        acknowledgedWarnings: c.req.valid("json")?.acknowledgedWarnings,
      }),
      200,
    ),
  )
  .openapi(itemTasksRoute, async (c) => {
    const hidden = await requestHiddenTaskProjectIds(c);
    return c.json({ tasks: await itemTasks(c.get("item"), hidden) }, 200);
  })
  .openapi(getSupersessionRoute, async (c) =>
    c.json(await supersessionView(c.get("item")), 200),
  )
  .openapi(renumberItemRoute, async (c) => {
    const row = await renumberItem({
      item: c.get("item"),
      userId: c.get("userId"),
      number: c.req.valid("json").number,
    });
    return c.json(await detailFor(c, row), 200);
  })
  .openapi(setSupersessionRoute, async (c) => {
    const item = c.get("item");
    await setSupersession({
      item,
      userId: c.get("userId"),
      values: c.req.valid("json"),
    });
    return c.json(await supersessionView(item), 200);
  })
  .openapi(clearSupersessionRoute, async (c) => {
    const item = c.get("item");
    await clearSupersession({ item, userId: c.get("userId") });
    return c.json(await supersessionView(item), 200);
  })
  .openapi(getTaskItemsRoute, async (c) => {
    const { taskId } = c.req.valid("param");
    await taskOr404(taskId);
    return c.json({ items: await taskItemsOf(taskId) }, 200);
  })
  .openapi(setTaskItemsRoute, async (c) => {
    const { taskId } = c.req.valid("param");
    const body = c.req.valid("json");
    const task = await taskOr404(taskId);
    const result = await setTaskItems({
      task,
      userId: c.get("userId"),
      items: body.items.map((entry) => ({
        itemId: entry.itemId,
        quantity: entry.quantity ?? null,
        unitId: entry.unitId ?? null,
        role: entry.role,
      })),
      acknowledgedWarnings: body.acknowledgedWarnings,
    });
    return c.json({ items: result }, 200);
  });

export default items;

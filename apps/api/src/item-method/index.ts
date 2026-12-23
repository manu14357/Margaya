import type { Context, MiddlewareHandler } from "hono";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { requestHiddenProjectIds } from "../project/visibility";
import { recordImportBody, recordImportReportSchema } from "../record-import";
import { boundedRequestBody } from "../utils/bounded-request-body";
import { preflightResponses } from "../utils/posting/preflight";
import {
  hasWorkspacePermission,
  requireWorkspacePermission,
} from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import {
  isWorkspaceAppEnabled,
  requireWorkspaceApp,
} from "../workspace-app/gate";
import {
  itemAccess,
  lineAccess,
  methodAccess,
  operationAccess,
  parameterAccess,
  rollupAccess,
  stepAccess,
  toolAccess,
} from "./access";
import { bomCsv, explodeBom } from "./explode";
import { importMethodRows } from "./import";
import { addLine, deleteLine, reorderLines, updateLine } from "./lines";
import {
  activateMethodVersion,
  copyMethodVersion,
  createMethod,
  deleteMethod,
  updateMethodNote,
} from "./methods";
import { getMethodDetail, listMethods, methodOptions } from "./read";
import {
  bomSchema,
  itemCostRollupListSchema,
  itemCostRollupSchema,
  itemMethodActivationSchema,
  itemMethodDeletedSchema,
  itemMethodDetailSchema,
  itemMethodListSchema,
  itemMethodOptionsSchema,
  whereUsedSchema,
} from "./response";
import reworkRoutes from "./rework-routes";
import { getRollup, listRollups, runRollup } from "./rollup";
import {
  addOperation,
  addParameter,
  addStep,
  addTool,
  deleteOperation,
  deleteParameter,
  deleteStep,
  deleteTool,
  reorderOperations,
  reorderSteps,
  updateOperation,
  updateParameter,
  updateStep,
  updateTool,
} from "./routing";
import {
  acknowledgeBody,
  bomQuery,
  copyMethodBody,
  createLineBody,
  createMethodBody,
  createOperationBody,
  createParameterBody,
  createStepBody,
  createToolBody,
  deleteQuery,
  itemIdParam,
  lineIdParam,
  methodIdParam,
  operationIdParam,
  parameterIdParam,
  reorderBody,
  rollupIdParam,
  runRollupBody,
  stepIdParam,
  toolIdParam,
  updateLineBody,
  updateMethodBody,
  updateOperationBody,
  updateParameterBody,
  updateStepBody,
  updateToolBody,
  workspaceIdParam,
} from "./schema";
import { ITEMS_APP_KEY } from "./types";
import { listWhereUsed } from "./where-used";

// Make methods (tag "Items: methods"), mounted under /items: versions, BOM
// lines, routing operations with their steps, tools and parameters, the
// exploded BOM, where-used and the cost roll-up. Reads need item:read and
// item_method:read; every write needs item_method:update and goes through
// assertMethodWritable (lock.ts); activating needs item_method:release.
// Every route needs the Items app on. Writes answer with the method's fresh
// detail, so the editor never refetches after its own change.

const TAGS = ["Items: methods"];
const APP_OFF = "the Items app is off in this workspace";
const app = requireWorkspaceApp(ITEMS_APP_KEY);

type Variables = BaseVariables & { workspaceId: string; methodId?: string };

const READ = { item: ["read"], item_method: ["read"] };
const WRITE = { item: ["read"], item_method: ["read", "update"] };
const RELEASE = { item: ["read"], item_method: ["read", "release"] };

function chain(
  access: MiddlewareHandler,
  permission: Record<string, string[]>,
): MiddlewareHandler[] {
  return [access, requireWorkspacePermission(permission), app];
}

function json<T>(schema: T) {
  return {
    required: true,
    content: { "application/json": { schema } },
  } as const;
}

const writeErrors = {
  400: errorResponse("An invalid field"),
  403: errorResponse(`Missing item_method:update, or ${APP_OFF}`),
  404: errorResponse("Unknown id, or one in another workspace"),
  409: preflightResponses[409],
  422: preflightResponses[422],
};

const LOCK_NOTE =
  "Refused with 409 METHOD_LOCKED when the method is not a draft, its change request is in review or approved, or release control enforces a released revision; with release control warn, 409 lists the warning to acknowledge.";

/** The delete routes take acknowledged warnings as a comma-separated query. */
function acknowledged(raw: string | undefined): string[] | undefined {
  if (!raw) return undefined;
  const codes = raw
    .split(",")
    .map((code) => code.trim())
    .filter(Boolean);
  return codes.length ? codes.slice(0, 50) : undefined;
}

/** Fresh detail of a method, without what the caller's hidden projects hold. */
async function methodDetail(c: Context, methodId: string) {
  return getMethodDetail(methodId, await requestHiddenProjectIds(c));
}

/** Fresh detail of the method a row route resolved (access.ts sets it). */
function rowMethodDetail(c: Context) {
  return methodDetail(c, c.get("methodId") ?? "");
}

// --- versions ---------------------------------------------------------------

const listMethodsRoute = createRoute({
  method: "get",
  operationId: "listItemMethods",
  path: "/item/{itemId}/methods",
  tags: TAGS,
  summary: "List an item's method versions",
  description:
    "Every version, newest first: draft, active (at most one) or archived, with its change request and how many lines and operations it holds. Needs item_method:read.",
  middleware: chain(itemAccess, READ),
  request: { params: itemIdParam },
  responses: {
    200: jsonResponse("The versions", itemMethodListSchema),
    403: errorResponse(`Missing item_method:read, or ${APP_OFF}`),
    404: errorResponse("Unknown item"),
  },
});

const createMethodRoute = createRoute({
  method: "post",
  operationId: "createItemMethod",
  path: "/item/{itemId}/methods",
  tags: TAGS,
  summary: "Start a new method version",
  description:
    "A new draft version, blank or copied from another version (of this item or another). Release control enforce refuses it on a released revision; change those through a change request. Needs item_method:update.",
  middleware: chain(itemAccess, WRITE),
  request: { params: itemIdParam, body: json(createMethodBody) },
  responses: {
    200: jsonResponse("The new draft", itemMethodDetailSchema),
    ...writeErrors,
  },
});

const getMethodRoute = createRoute({
  method: "get",
  operationId: "getItemMethod",
  path: "/method/{methodId}",
  tags: TAGS,
  summary: "Get a method version",
  description:
    "The version with its BOM lines, operations (with steps, tools and parameters) and whether it can be edited now, and if not, why. Needs item_method:read.",
  middleware: chain(methodAccess, READ),
  request: { params: methodIdParam },
  responses: {
    200: jsonResponse("The method", itemMethodDetailSchema),
    403: errorResponse(`Missing item_method:read, or ${APP_OFF}`),
    404: errorResponse("Unknown method"),
  },
});

const updateMethodRoute = createRoute({
  method: "patch",
  operationId: "updateItemMethod",
  path: "/method/{methodId}",
  tags: TAGS,
  summary: "Edit a draft version's note",
  description: `Needs item_method:update. ${LOCK_NOTE}`,
  middleware: chain(methodAccess, WRITE),
  request: { params: methodIdParam, body: json(updateMethodBody) },
  responses: {
    200: jsonResponse("The method", itemMethodDetailSchema),
    ...writeErrors,
  },
});

const deleteMethodRoute = createRoute({
  method: "delete",
  operationId: "deleteItemMethod",
  path: "/method/{methodId}",
  tags: TAGS,
  summary: "Delete a draft version",
  description: `Only a draft no change request owns. Needs item_method:update. ${LOCK_NOTE}`,
  middleware: chain(methodAccess, WRITE),
  request: { params: methodIdParam, query: deleteQuery },
  responses: {
    200: jsonResponse("Deleted", itemMethodDeletedSchema),
    ...writeErrors,
  },
});

const activateMethodRoute = createRoute({
  method: "post",
  operationId: "activateItemMethod",
  path: "/method/{methodId}/activate",
  tags: TAGS,
  summary: "Make a version the active one",
  description:
    "Locks every version of the item, archives the version that was active, and moves parent BOM lines that used another version of this item to this one. Activating the active version again is refused (409 METHOD_ALREADY_ACTIVE); an archived version can be restored this way. A change request's draft is activated by releasing the change. Needs item_method:release.",
  middleware: chain(methodAccess, RELEASE),
  request: { params: methodIdParam, body: json(acknowledgeBody) },
  responses: {
    200: jsonResponse(
      "What the activation changed",
      itemMethodActivationSchema,
    ),
    ...writeErrors,
    403: errorResponse(`Missing item_method:release, or ${APP_OFF}`),
  },
});

const copyMethodRoute = createRoute({
  method: "post",
  operationId: "copyItemMethod",
  path: "/method/{methodId}/copy",
  tags: TAGS,
  summary: "Copy a version to an item",
  description:
    "Copies the lines, operations, steps, tools and parameters as the target item's next version: a draft (item_method:update) or straight to active (item_method:release too). A copy that would make a BOM loop is refused with 422 BOM_LOOP.",
  middleware: chain(methodAccess, WRITE),
  request: { params: methodIdParam, body: json(copyMethodBody) },
  responses: {
    200: jsonResponse("The new version", itemMethodDetailSchema),
    ...writeErrors,
  },
});

// --- BOM lines --------------------------------------------------------------

const addLineRoute = createRoute({
  method: "post",
  operationId: "addItemMethodLine",
  path: "/method/{methodId}/lines",
  tags: TAGS,
  summary: "Add a BOM line",
  description: `A component (part, material or consumable) with a quantity per unit of the parent, in the component's unit or another unit with a conversion factor. A component that would make a BOM loop is refused with 422 BOM_LOOP. Needs item_method:update. ${LOCK_NOTE}`,
  middleware: chain(methodAccess, WRITE),
  request: { params: methodIdParam, body: json(createLineBody) },
  responses: {
    200: jsonResponse("The method", itemMethodDetailSchema),
    ...writeErrors,
  },
});

const reorderLinesRoute = createRoute({
  method: "post",
  operationId: "reorderItemMethodLines",
  path: "/method/{methodId}/lines/reorder",
  tags: TAGS,
  summary: "Reorder BOM lines",
  description: `Every line id of the method, in the new order. Needs item_method:update. ${LOCK_NOTE}`,
  middleware: chain(methodAccess, WRITE),
  request: { params: methodIdParam, body: json(reorderBody) },
  responses: {
    200: jsonResponse("The method", itemMethodDetailSchema),
    ...writeErrors,
  },
});

const updateLineRoute = createRoute({
  method: "patch",
  operationId: "updateItemMethodLine",
  path: "/method-line/{lineId}",
  tags: TAGS,
  summary: "Edit a BOM line",
  description: `Needs item_method:update. ${LOCK_NOTE}`,
  middleware: chain(lineAccess, WRITE),
  request: { params: lineIdParam, body: json(updateLineBody) },
  responses: {
    200: jsonResponse("The method", itemMethodDetailSchema),
    ...writeErrors,
  },
});

const deleteLineRoute = createRoute({
  method: "delete",
  operationId: "deleteItemMethodLine",
  path: "/method-line/{lineId}",
  tags: TAGS,
  summary: "Remove a BOM line",
  description: `Needs item_method:update. ${LOCK_NOTE}`,
  middleware: chain(lineAccess, WRITE),
  request: { params: lineIdParam, query: deleteQuery },
  responses: {
    200: jsonResponse("The method", itemMethodDetailSchema),
    ...writeErrors,
  },
});

const IMPORT_NOTE =
  "The whole file is checked first, with the same rules as the editor, and nothing is written while any row has a problem; dryRun only reports. Then every row is written in one transaction. Rows the file leaves out stay. A component with a warning to accept (superseded, obsolete, a draft revision) is refused: add it on the page. Needs item_method:update. " +
  LOCK_NOTE;

const MAX_METHOD_IMPORT_BYTES = 1024 * 1024;

const importLinesRoute = createRoute({
  method: "post",
  operationId: "importItemMethodLines",
  path: "/method/{methodId}/lines/import",
  tags: TAGS,
  summary: "Import BOM lines from CSV",
  description: `Columns: component (the item number, required), revision (when several revisions share the number), quantity (per unit of the parent, required), unit (a unit code; default the component's unit), conversion_factor (how many of the component's unit one of that unit holds, needed with another unit), scrap_percent, operation (the name of an operation of this method) and note. A row whose component is on the method already changes that line, in the columns the file has; other rows are added at the end. ${IMPORT_NOTE}`,
  middleware: [
    boundedRequestBody(MAX_METHOD_IMPORT_BYTES * 2 + 4096),
    ...chain(methodAccess, WRITE),
  ] as const,
  request: { params: methodIdParam, body: json(recordImportBody) },
  responses: {
    200: jsonResponse(
      "What was, or would be, written",
      recordImportReportSchema,
    ),
    ...writeErrors,
    413: errorResponse("The file is too large"),
  },
});

const importOperationsRoute = createRoute({
  method: "post",
  operationId: "importItemMethodOperations",
  path: "/method/{methodId}/operations/import",
  tags: TAGS,
  summary: "Import routing operations from CSV",
  description: `Columns: name (required), type (process, assembly or inspection; default process), work_center (a work center's name), setup_minutes (once per lot), run_minutes (per unit) and instruction. A row whose name is an operation of the method already changes that operation, in the columns the file has; other rows are added at the end. ${IMPORT_NOTE}`,
  middleware: [
    boundedRequestBody(MAX_METHOD_IMPORT_BYTES * 2 + 4096),
    ...chain(methodAccess, WRITE),
  ] as const,
  request: { params: methodIdParam, body: json(recordImportBody) },
  responses: {
    200: jsonResponse(
      "What was, or would be, written",
      recordImportReportSchema,
    ),
    ...writeErrors,
    413: errorResponse("The file is too large"),
  },
});

// --- operations -------------------------------------------------------------

const addOperationRoute = createRoute({
  method: "post",
  operationId: "addItemMethodOperation",
  path: "/method/{methodId}/operations",
  tags: TAGS,
  summary: "Add a routing operation",
  description: `A process, assembly or inspection step with setup minutes (once per lot) and run minutes (per unit), at a work center or a typed place. Needs item_method:update. ${LOCK_NOTE}`,
  middleware: chain(methodAccess, WRITE),
  request: { params: methodIdParam, body: json(createOperationBody) },
  responses: {
    200: jsonResponse("The method", itemMethodDetailSchema),
    ...writeErrors,
  },
});

const reorderOperationsRoute = createRoute({
  method: "post",
  operationId: "reorderItemMethodOperations",
  path: "/method/{methodId}/operations/reorder",
  tags: TAGS,
  summary: "Reorder routing operations",
  description: `Every operation id of the method, in the new order. Needs item_method:update. ${LOCK_NOTE}`,
  middleware: chain(methodAccess, WRITE),
  request: { params: methodIdParam, body: json(reorderBody) },
  responses: {
    200: jsonResponse("The method", itemMethodDetailSchema),
    ...writeErrors,
  },
});

const updateOperationRoute = createRoute({
  method: "patch",
  operationId: "updateItemMethodOperation",
  path: "/method-operation/{operationId}",
  tags: TAGS,
  summary: "Edit a routing operation",
  description: `Needs item_method:update. ${LOCK_NOTE}`,
  middleware: chain(operationAccess, WRITE),
  request: { params: operationIdParam, body: json(updateOperationBody) },
  responses: {
    200: jsonResponse("The method", itemMethodDetailSchema),
    ...writeErrors,
  },
});

const deleteOperationRoute = createRoute({
  method: "delete",
  operationId: "deleteItemMethodOperation",
  path: "/method-operation/{operationId}",
  tags: TAGS,
  summary: "Remove a routing operation",
  description: `Its steps, tools and parameters go with it; BOM lines consumed at it stay, linked to no operation. Needs item_method:update. ${LOCK_NOTE}`,
  middleware: chain(operationAccess, WRITE),
  request: { params: operationIdParam, query: deleteQuery },
  responses: {
    200: jsonResponse("The method", itemMethodDetailSchema),
    ...writeErrors,
  },
});

// --- steps, tools and parameters (2+) ---------------------------------------

const addStepRoute = createRoute({
  method: "post",
  operationId: "addItemOperationStep",
  path: "/method-operation/{operationId}/steps",
  tags: TAGS,
  summary: "Add a typed step to an operation",
  description: `A pass/fail, number (with limits and unit), text, photo or pick-from-list step. Needs item_method:update. ${LOCK_NOTE}`,
  middleware: chain(operationAccess, WRITE),
  request: { params: operationIdParam, body: json(createStepBody) },
  responses: {
    200: jsonResponse("The method", itemMethodDetailSchema),
    ...writeErrors,
  },
});

const reorderStepsRoute = createRoute({
  method: "post",
  operationId: "reorderItemOperationSteps",
  path: "/method-operation/{operationId}/steps/reorder",
  tags: TAGS,
  summary: "Reorder an operation's steps",
  description: `Every step id of the operation, in the new order. Needs item_method:update. ${LOCK_NOTE}`,
  middleware: chain(operationAccess, WRITE),
  request: { params: operationIdParam, body: json(reorderBody) },
  responses: {
    200: jsonResponse("The method", itemMethodDetailSchema),
    ...writeErrors,
  },
});

const updateStepRoute = createRoute({
  method: "patch",
  operationId: "updateItemOperationStep",
  path: "/operation-step/{stepId}",
  tags: TAGS,
  summary: "Edit an operation step",
  description: `Needs item_method:update. ${LOCK_NOTE}`,
  middleware: chain(stepAccess, WRITE),
  request: { params: stepIdParam, body: json(updateStepBody) },
  responses: {
    200: jsonResponse("The method", itemMethodDetailSchema),
    ...writeErrors,
  },
});

const deleteStepRoute = createRoute({
  method: "delete",
  operationId: "deleteItemOperationStep",
  path: "/operation-step/{stepId}",
  tags: TAGS,
  summary: "Remove an operation step",
  description: `Needs item_method:update. ${LOCK_NOTE}`,
  middleware: chain(stepAccess, WRITE),
  request: { params: stepIdParam, query: deleteQuery },
  responses: {
    200: jsonResponse("The method", itemMethodDetailSchema),
    ...writeErrors,
  },
});

const addToolRoute = createRoute({
  method: "post",
  operationId: "addItemOperationTool",
  path: "/method-operation/{operationId}/tools",
  tags: TAGS,
  summary: "Add a tool to an operation",
  description: `An active item of kind tool, once per operation. Needs item_method:update. ${LOCK_NOTE}`,
  middleware: chain(operationAccess, WRITE),
  request: { params: operationIdParam, body: json(createToolBody) },
  responses: {
    200: jsonResponse("The method", itemMethodDetailSchema),
    ...writeErrors,
  },
});

const updateToolRoute = createRoute({
  method: "patch",
  operationId: "updateItemOperationTool",
  path: "/operation-tool/{toolId}",
  tags: TAGS,
  summary: "Edit an operation tool",
  description: `Needs item_method:update. ${LOCK_NOTE}`,
  middleware: chain(toolAccess, WRITE),
  request: { params: toolIdParam, body: json(updateToolBody) },
  responses: {
    200: jsonResponse("The method", itemMethodDetailSchema),
    ...writeErrors,
  },
});

const deleteToolRoute = createRoute({
  method: "delete",
  operationId: "deleteItemOperationTool",
  path: "/operation-tool/{toolId}",
  tags: TAGS,
  summary: "Remove an operation tool",
  description: `Needs item_method:update. ${LOCK_NOTE}`,
  middleware: chain(toolAccess, WRITE),
  request: { params: toolIdParam, query: deleteQuery },
  responses: {
    200: jsonResponse("The method", itemMethodDetailSchema),
    ...writeErrors,
  },
});

const addParameterRoute = createRoute({
  method: "post",
  operationId: "addItemOperationParameter",
  path: "/method-operation/{operationId}/parameters",
  tags: TAGS,
  summary: "Add a parameter to an operation",
  description: `A named setting such as a temperature or a speed; names are unique per operation, ignoring case. Needs item_method:update. ${LOCK_NOTE}`,
  middleware: chain(operationAccess, WRITE),
  request: { params: operationIdParam, body: json(createParameterBody) },
  responses: {
    200: jsonResponse("The method", itemMethodDetailSchema),
    ...writeErrors,
  },
});

const updateParameterRoute = createRoute({
  method: "patch",
  operationId: "updateItemOperationParameter",
  path: "/operation-parameter/{parameterId}",
  tags: TAGS,
  summary: "Edit an operation parameter",
  description: `Needs item_method:update. ${LOCK_NOTE}`,
  middleware: chain(parameterAccess, WRITE),
  request: { params: parameterIdParam, body: json(updateParameterBody) },
  responses: {
    200: jsonResponse("The method", itemMethodDetailSchema),
    ...writeErrors,
  },
});

const deleteParameterRoute = createRoute({
  method: "delete",
  operationId: "deleteItemOperationParameter",
  path: "/operation-parameter/{parameterId}",
  tags: TAGS,
  summary: "Remove an operation parameter",
  description: `Needs item_method:update. ${LOCK_NOTE}`,
  middleware: chain(parameterAccess, WRITE),
  request: { params: parameterIdParam, query: deleteQuery },
  responses: {
    200: jsonResponse("The method", itemMethodDetailSchema),
    ...writeErrors,
  },
});

// --- BOM, where-used and pickers --------------------------------------------

const bomRoute = createRoute({
  method: "get",
  operationId: "getItemBom",
  path: "/item/{itemId}/bom",
  tags: TAGS,
  summary: "Exploded BOM",
  description:
    "The item's active method (or its newest plain draft, or the version named) exploded level by level, with quantities per root unit with and without scrap. Made components explode through the version their line names, else their active one. Capped by depth and node count; a loop is flagged, not walked. Needs item_method:read.",
  middleware: chain(itemAccess, READ),
  request: { params: itemIdParam, query: bomQuery },
  responses: {
    200: jsonResponse("The exploded BOM", bomSchema),
    403: errorResponse(`Missing item_method:read, or ${APP_OFF}`),
    404: errorResponse("Unknown item or method"),
  },
});

const bomCsvRoute = createRoute({
  method: "get",
  operationId: "exportItemBom",
  path: "/item/{itemId}/bom.csv",
  tags: TAGS,
  summary: "Export the exploded BOM as CSV",
  description:
    "The exploded BOM's rows, one per node, safe to open in a spreadsheet. Needs item_method:read.",
  middleware: chain(itemAccess, READ),
  request: { params: itemIdParam, query: bomQuery },
  responses: {
    200: {
      description: "The CSV file",
      content: { "text/csv": { schema: { type: "string" as const } } },
    },
    403: errorResponse(`Missing item_method:read, or ${APP_OFF}`),
    404: errorResponse("Unknown item or method"),
  },
});

const usedInRoute = createRoute({
  method: "get",
  operationId: "listItemUsedIn",
  path: "/item/{itemId}/used-in",
  tags: TAGS,
  summary: "Where an item is used",
  description:
    "Parent BOMs (active and draft versions), operations that need it as a tool, linked tasks and their projects (never from projects hidden from the caller), inspection checklists its operations name, and open change requests that own a draft of it. Needs item:read.",
  middleware: chain(itemAccess, { item: ["read"] }),
  request: { params: itemIdParam },
  responses: {
    200: jsonResponse("Where it is used", whereUsedSchema),
    403: errorResponse(`Missing item:read, or ${APP_OFF}`),
    404: errorResponse("Unknown item"),
  },
});

const optionsRoute = createRoute({
  method: "get",
  operationId: "getItemMethodOptions",
  path: "/workspace/{workspaceId}/method-options",
  tags: TAGS,
  summary: "Pickers for routing operations",
  description:
    "Active work centers and processes (when the Maintenance app is on and the caller has work_center:read) and inspection checklists outside hidden projects. Names only, never rates. Needs item_method:read.",
  middleware: chain(workspaceAccess.fromParam(), READ),
  request: { params: workspaceIdParam },
  responses: {
    200: jsonResponse("The options", itemMethodOptionsSchema),
    403: errorResponse(`Missing item_method:read, or ${APP_OFF}`),
  },
});

// --- cost roll-up (2+) ------------------------------------------------------

const runRollupRoute = createRoute({
  method: "post",
  operationId: "runItemCostRollup",
  path: "/item/{itemId}/cost-rollups",
  tags: TAGS,
  summary: "Run a BOM cost roll-up",
  description:
    "Report only: rolls material (from sub-assemblies and the assumed costs of bought and stocked components), labour, machine and overhead (charged once) up the BOM for a lot size, from today's cost rates, and saves a snapshot. It never writes an item's cost. Needs item_cost:update; the amounts come back only with cost:read.",
  middleware: chain(itemAccess, { item: ["read"], item_cost: ["update"] }),
  request: { params: itemIdParam, body: json(runRollupBody) },
  responses: {
    200: jsonResponse("The snapshot", itemCostRollupSchema),
    400: errorResponse("An invalid field"),
    403: errorResponse(`Missing item_cost:update, or ${APP_OFF}`),
    404: errorResponse("Unknown item or method"),
    422: errorResponse("The item has no method to roll up"),
  },
});

const listRollupsRoute = createRoute({
  method: "get",
  operationId: "listItemCostRollups",
  path: "/item/{itemId}/cost-rollups",
  tags: TAGS,
  summary: "List an item's cost roll-ups",
  description:
    "Snapshots, newest first, without the per-node detail. Needs cost:read.",
  middleware: chain(itemAccess, { item: ["read"], cost: ["read"] }),
  request: { params: itemIdParam },
  responses: {
    200: jsonResponse("The snapshots", itemCostRollupListSchema),
    403: errorResponse(`Missing cost:read, or ${APP_OFF}`),
    404: errorResponse("Unknown item"),
  },
});

const getRollupRoute = createRoute({
  method: "get",
  operationId: "getItemCostRollup",
  path: "/cost-rollup/{rollupId}",
  tags: TAGS,
  summary: "Get a cost roll-up",
  description:
    "One snapshot with its per-node and per-operation detail, the costs it assumed and what was missing. Needs cost:read.",
  middleware: chain(rollupAccess, { item: ["read"], cost: ["read"] }),
  request: { params: rollupIdParam },
  responses: {
    200: jsonResponse("The snapshot", itemCostRollupSchema),
    403: errorResponse(`Missing cost:read, or ${APP_OFF}`),
    404: errorResponse("Unknown roll-up"),
  },
});

function withoutAmounts<T extends object>(rollup: T) {
  return {
    ...rollup,
    materialMinor: null,
    labourMinor: null,
    machineMinor: null,
    overheadMinor: null,
    totalMinor: null,
    detail: null,
    amountsHidden: true,
  };
}

const itemMethod = apiRouter<Variables>()
  .openapi(listMethodsRoute, async (c) => {
    const { itemId } = c.req.valid("param");
    const hidden = await requestHiddenProjectIds(c);
    return c.json(await listMethods(itemId, hidden), 200);
  })
  .openapi(createMethodRoute, async (c) => {
    const { itemId } = c.req.valid("param");
    const body = c.req.valid("json");
    const method = await createMethod({
      itemId,
      actorId: c.get("userId"),
      fromMethodId: body.fromMethodId ?? null,
      note: body.note ?? null,
    });
    return c.json(await methodDetail(c, method.id), 200);
  })
  .openapi(getMethodRoute, async (c) => {
    const { methodId } = c.req.valid("param");
    return c.json(await methodDetail(c, methodId), 200);
  })
  .openapi(updateMethodRoute, async (c) => {
    const { methodId } = c.req.valid("param");
    const body = c.req.valid("json");
    await updateMethodNote({
      methodId,
      actorId: c.get("userId"),
      note: body.note ?? null,
      acknowledgedWarnings: body.acknowledgedWarnings,
    });
    return c.json(await methodDetail(c, methodId), 200);
  })
  .openapi(deleteMethodRoute, async (c) => {
    const { methodId } = c.req.valid("param");
    const query = c.req.valid("query");
    const result = await deleteMethod({
      methodId,
      actorId: c.get("userId"),
      acknowledgedWarnings: acknowledged(query.acknowledgedWarnings),
    });
    return c.json(result, 200);
  })
  .openapi(activateMethodRoute, async (c) => {
    const { methodId } = c.req.valid("param");
    const body = c.req.valid("json");
    const result = await activateMethodVersion({
      methodId,
      actorId: c.get("userId"),
      acknowledgedWarnings: body.acknowledgedWarnings,
    });
    return c.json(
      {
        method: {
          id: result.method.id,
          version: result.method.version,
          status: result.method.status,
        },
        archivedMethodId: result.archivedMethodId,
        repointedLineCount: result.repointedLineCount,
        repointedMethodIds: result.repointedMethods.map(
          (parent) => parent.methodId,
        ),
      },
      200,
    );
  })
  .openapi(copyMethodRoute, async (c) => {
    const { methodId } = c.req.valid("param");
    const body = c.req.valid("json");
    // Straight to active is a release: it needs the release right too.
    if (
      body.status === "active" &&
      !(await hasWorkspacePermission(c, { item_method: ["release"] }))
    ) {
      return c.text("Insufficient permissions", 403);
    }
    const method = await copyMethodVersion({
      methodId,
      actorId: c.get("userId"),
      toItemId: body.toItemId,
      status: body.status,
      acknowledgedWarnings: body.acknowledgedWarnings,
    });
    return c.json(await methodDetail(c, method.id), 200);
  })
  .openapi(addLineRoute, async (c) => {
    const { methodId } = c.req.valid("param");
    const { acknowledgedWarnings, ...line } = c.req.valid("json");
    await addLine({
      methodId,
      actorId: c.get("userId"),
      line,
      acknowledgedWarnings,
    });
    return c.json(await methodDetail(c, methodId), 200);
  })
  .openapi(reorderLinesRoute, async (c) => {
    const { methodId } = c.req.valid("param");
    const body = c.req.valid("json");
    await reorderLines({
      methodId,
      actorId: c.get("userId"),
      ids: body.ids,
      acknowledgedWarnings: body.acknowledgedWarnings,
    });
    return c.json(await methodDetail(c, methodId), 200);
  })
  .openapi(updateLineRoute, async (c) => {
    const { lineId } = c.req.valid("param");
    const { acknowledgedWarnings, ...patch } = c.req.valid("json");
    await updateLine({
      lineId,
      actorId: c.get("userId"),
      patch,
      acknowledgedWarnings,
    });
    return c.json(await rowMethodDetail(c), 200);
  })
  .openapi(deleteLineRoute, async (c) => {
    const { lineId } = c.req.valid("param");
    const query = c.req.valid("query");
    await deleteLine({
      lineId,
      actorId: c.get("userId"),
      acknowledgedWarnings: acknowledged(query.acknowledgedWarnings),
    });
    return c.json(await rowMethodDetail(c), 200);
  })
  .openapi(addOperationRoute, async (c) => {
    const { methodId } = c.req.valid("param");
    const { acknowledgedWarnings, ...operation } = c.req.valid("json");
    await addOperation({
      methodId,
      actorId: c.get("userId"),
      operation,
      acknowledgedWarnings,
      hiddenProjectIds: await requestHiddenProjectIds(c),
    });
    return c.json(await methodDetail(c, methodId), 200);
  })
  .openapi(reorderOperationsRoute, async (c) => {
    const { methodId } = c.req.valid("param");
    const body = c.req.valid("json");
    await reorderOperations({
      methodId,
      actorId: c.get("userId"),
      ids: body.ids,
      acknowledgedWarnings: body.acknowledgedWarnings,
    });
    return c.json(await methodDetail(c, methodId), 200);
  })
  .openapi(updateOperationRoute, async (c) => {
    const { operationId } = c.req.valid("param");
    const { acknowledgedWarnings, ...patch } = c.req.valid("json");
    await updateOperation({
      operationId,
      actorId: c.get("userId"),
      patch,
      acknowledgedWarnings,
      hiddenProjectIds: await requestHiddenProjectIds(c),
    });
    return c.json(await rowMethodDetail(c), 200);
  })
  .openapi(deleteOperationRoute, async (c) => {
    const { operationId } = c.req.valid("param");
    const query = c.req.valid("query");
    await deleteOperation({
      operationId,
      actorId: c.get("userId"),
      acknowledgedWarnings: acknowledged(query.acknowledgedWarnings),
    });
    return c.json(await rowMethodDetail(c), 200);
  })
  .openapi(addStepRoute, async (c) => {
    const { operationId } = c.req.valid("param");
    const { acknowledgedWarnings, ...step } = c.req.valid("json");
    await addStep({
      operationId,
      actorId: c.get("userId"),
      step,
      acknowledgedWarnings,
    });
    return c.json(await rowMethodDetail(c), 200);
  })
  .openapi(reorderStepsRoute, async (c) => {
    const { operationId } = c.req.valid("param");
    const body = c.req.valid("json");
    await reorderSteps({
      operationId,
      actorId: c.get("userId"),
      ids: body.ids,
      acknowledgedWarnings: body.acknowledgedWarnings,
    });
    return c.json(await rowMethodDetail(c), 200);
  })
  .openapi(updateStepRoute, async (c) => {
    const { stepId } = c.req.valid("param");
    const { acknowledgedWarnings, ...patch } = c.req.valid("json");
    await updateStep({
      stepId,
      actorId: c.get("userId"),
      patch,
      acknowledgedWarnings,
    });
    return c.json(await rowMethodDetail(c), 200);
  })
  .openapi(deleteStepRoute, async (c) => {
    const { stepId } = c.req.valid("param");
    const query = c.req.valid("query");
    await deleteStep({
      stepId,
      actorId: c.get("userId"),
      acknowledgedWarnings: acknowledged(query.acknowledgedWarnings),
    });
    return c.json(await rowMethodDetail(c), 200);
  })
  .openapi(addToolRoute, async (c) => {
    const { operationId } = c.req.valid("param");
    const { acknowledgedWarnings, ...tool } = c.req.valid("json");
    await addTool({
      operationId,
      actorId: c.get("userId"),
      tool,
      acknowledgedWarnings,
    });
    return c.json(await rowMethodDetail(c), 200);
  })
  .openapi(updateToolRoute, async (c) => {
    const { toolId } = c.req.valid("param");
    const { acknowledgedWarnings, ...patch } = c.req.valid("json");
    await updateTool({
      toolId,
      actorId: c.get("userId"),
      patch,
      acknowledgedWarnings,
    });
    return c.json(await rowMethodDetail(c), 200);
  })
  .openapi(deleteToolRoute, async (c) => {
    const { toolId } = c.req.valid("param");
    const query = c.req.valid("query");
    await deleteTool({
      toolId,
      actorId: c.get("userId"),
      acknowledgedWarnings: acknowledged(query.acknowledgedWarnings),
    });
    return c.json(await rowMethodDetail(c), 200);
  })
  .openapi(addParameterRoute, async (c) => {
    const { operationId } = c.req.valid("param");
    const { acknowledgedWarnings, ...parameter } = c.req.valid("json");
    await addParameter({
      operationId,
      actorId: c.get("userId"),
      parameter,
      acknowledgedWarnings,
    });
    return c.json(await rowMethodDetail(c), 200);
  })
  .openapi(updateParameterRoute, async (c) => {
    const { parameterId } = c.req.valid("param");
    const { acknowledgedWarnings, ...patch } = c.req.valid("json");
    await updateParameter({
      parameterId,
      actorId: c.get("userId"),
      patch,
      acknowledgedWarnings,
    });
    return c.json(await rowMethodDetail(c), 200);
  })
  .openapi(deleteParameterRoute, async (c) => {
    const { parameterId } = c.req.valid("param");
    const query = c.req.valid("query");
    await deleteParameter({
      parameterId,
      actorId: c.get("userId"),
      acknowledgedWarnings: acknowledged(query.acknowledgedWarnings),
    });
    return c.json(await rowMethodDetail(c), 200);
  })
  .openapi(bomRoute, async (c) => {
    const { itemId } = c.req.valid("param");
    const query = c.req.valid("query");
    return c.json(await explodeBom(c.get("workspaceId"), itemId, query), 200);
  })
  .openapi(bomCsvRoute, async (c) => {
    const { itemId } = c.req.valid("param");
    const query = c.req.valid("query");
    const bom = await explodeBom(c.get("workspaceId"), itemId, query);
    return c.body(bomCsv(bom.nodes), 200, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="bom-${itemId}.csv"`,
    });
  })
  .openapi(usedInRoute, async (c) => {
    const { itemId } = c.req.valid("param");
    return c.json(
      await listWhereUsed(c.get("workspaceId"), itemId, {
        hiddenProjectIds: await requestHiddenProjectIds(c),
      }),
      200,
    );
  })
  .openapi(optionsRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const [canReadWorkCenters, maintenanceOn, hiddenProjectIds] =
      await Promise.all([
        hasWorkspacePermission(c, { work_center: ["read"] }),
        isWorkspaceAppEnabled(workspaceId, "maintenance"),
        requestHiddenProjectIds(c),
      ]);
    return c.json(
      await methodOptions(workspaceId, {
        workCenters: canReadWorkCenters && maintenanceOn,
        hiddenProjectIds,
      }),
      200,
    );
  })
  .openapi(runRollupRoute, async (c) => {
    const { itemId } = c.req.valid("param");
    const body = c.req.valid("json");
    const rollup = await runRollup({
      itemId,
      actorId: c.get("userId"),
      methodId: body.methodId ?? null,
      lotSize: body.lotSize,
      assumedCosts: body.assumedCosts ?? null,
    });
    const canSee = await hasWorkspacePermission(c, { cost: ["read"] });
    return c.json(
      canSee ? { ...rollup, amountsHidden: false } : withoutAmounts(rollup),
      200,
    );
  })
  .openapi(listRollupsRoute, async (c) => {
    const { itemId } = c.req.valid("param");
    const rollups = await listRollups(itemId);
    return c.json(
      {
        rollups: rollups.map((rollup) => ({
          ...rollup,
          amountsHidden: false,
        })),
      },
      200,
    );
  })
  .openapi(getRollupRoute, async (c) => {
    const { rollupId } = c.req.valid("param");
    return c.json(
      { ...(await getRollup(rollupId)), amountsHidden: false },
      200,
    );
  });

// The CSV imports of a method's lines and operations.
const methodImports = apiRouter<Variables>()
  .openapi(importLinesRoute, async (c) => {
    const { methodId } = c.req.valid("param");
    return c.json(
      await importMethodRows({
        kind: "bom",
        methodId,
        workspaceId: c.get("workspaceId"),
        actorId: c.get("userId"),
        ...c.req.valid("json"),
      }),
      200,
    );
  })
  .openapi(importOperationsRoute, async (c) => {
    const { methodId } = c.req.valid("param");
    return c.json(
      await importMethodRows({
        kind: "routing",
        methodId,
        workspaceId: c.get("workspaceId"),
        actorId: c.get("userId"),
        ...c.req.valid("json"),
      }),
      200,
    );
  });

// Rework routings and the CSV imports on a method.
export default itemMethod.route("/", reworkRoutes).route("/", methodImports);

import { createRoute, errorResponse, jsonResponse } from "../openapi";
import { requireProductionApp } from "../production/platform";
import { preflightResponses } from "../utils/posting";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { workOrderAccess } from "../work-order/access";
import {
  demandListSchema,
  itemDemandSchema,
  materialRefSchema,
  moveResultSchema,
  orderMaterialsSchema,
  orderOutputSchema,
  pickingResultSchema,
  receiveResultSchema,
  scanResultSchema,
} from "./response";
import {
  addMaterialBody,
  demandQuery,
  issueBody,
  issueDocumentParam,
  itemParam,
  materialParam,
  orderParam,
  pickingBody,
  receiveBody,
  returnBody,
  scanQuery,
  undoIssueBody,
  updateMaterialBody,
  workspaceParam,
} from "./schema";

// Material and finished goods of work orders, mounted under /production.
// Each route needs the Production app on and a permission; an order of a
// project the caller can't see answers 404.

const TAGS = ["Production"];
const NOT_FOUND = "Unknown work order, or one in a project you can't see";

type Permission = Record<string, string[]>;
const orderAccess = (...permissions: Permission[]) => [
  workOrderAccess(),
  ...permissions.map(requireWorkspacePermission),
  requireProductionApp(),
];
const workspaceRead = [
  workspaceAccess.fromParam(),
  requireWorkspacePermission({ work_order: ["read"] }),
  requireProductionApp(),
];
const json = <Schema>(schema: Schema) => ({
  required: true,
  content: { "application/json": { schema } },
});
const denied = (permission: string) =>
  errorResponse(
    `Missing ${permission}, or the Production app is off in this workspace`,
  );
const gone = errorResponse(NOT_FOUND);
const materialGone = errorResponse(`${NOT_FOUND}, or unknown material`);
const invalid = errorResponse("An invalid field");
const conflict = errorResponse("The order's status doesn't allow this now");

export const materialsRoute = createRoute({
  method: "get",
  operationId: "getWorkOrderMaterials",
  path: "/{workspaceId}/orders/{orderId}/materials",
  tags: TAGS,
  summary: "Get an order's materials",
  description:
    "What the order needs, what was issued, what is still missing, the lots on it and its stock documents. Needs work_order:read; stock figures also need stock:read and are null without it.",
  middleware: orderAccess({ work_order: ["read"] }),
  request: { params: orderParam },
  responses: {
    200: jsonResponse("The materials", orderMaterialsSchema),
    403: denied("work_order:read"),
    404: gone,
  },
});

export const addMaterialRoute = createRoute({
  method: "post",
  operationId: "addWorkOrderMaterial",
  path: "/{workspaceId}/orders/{orderId}/materials",
  tags: TAGS,
  summary: "Add a material to an order",
  description:
    "Changes this order only, never the item's own method. Refused once the order is completed. Needs work_order:update.",
  middleware: orderAccess({ work_order: ["update"] }),
  request: { params: orderParam, body: json(addMaterialBody) },
  responses: {
    201: jsonResponse("The material", materialRefSchema),
    400: invalid,
    403: denied("work_order:update"),
    404: gone,
    409: conflict,
  },
});

export const updateMaterialRoute = createRoute({
  method: "patch",
  operationId: "updateWorkOrderMaterial",
  path: "/{workspaceId}/orders/{orderId}/materials/{materialId}",
  tags: TAGS,
  summary: "Change a material of an order",
  description:
    "The required quantity is worked out again. Needs work_order:update.",
  middleware: orderAccess({ work_order: ["update"] }),
  request: { params: materialParam, body: json(updateMaterialBody) },
  responses: {
    200: jsonResponse("The material", materialRefSchema),
    400: invalid,
    403: denied("work_order:update"),
    404: materialGone,
    409: conflict,
  },
});

export const removeMaterialRoute = createRoute({
  method: "delete",
  operationId: "removeWorkOrderMaterial",
  path: "/{workspaceId}/orders/{orderId}/materials/{materialId}",
  tags: TAGS,
  summary: "Remove a material from an order",
  description:
    "Refused while some of it is issued: return that first. Needs work_order:update.",
  middleware: orderAccess({ work_order: ["update"] }),
  request: { params: materialParam },
  responses: {
    204: { description: "Removed" },
    403: denied("work_order:update"),
    404: materialGone,
    409: conflict,
  },
});

export const issueRoute = createRoute({
  method: "post",
  operationId: "issueWorkOrderMaterial",
  path: "/{workspaceId}/orders/{orderId}/materials/issue",
  tags: TAGS,
  summary: "Issue material to an order",
  description:
    "Takes material out of stock for the order, as a posted stock document. More than the order needs is refused above the workspace's tolerance (422) and, by setting, warned about within it (409). Batch and serial items name their lots. With the Inventory app off only the quantities are kept. Needs work_order:report.",
  middleware: orderAccess({ work_order: ["report"] }),
  request: { params: orderParam, body: json(issueBody) },
  responses: {
    200: jsonResponse("The stock document", moveResultSchema),
    400: invalid,
    403: denied("work_order:report"),
    404: materialGone,
    ...preflightResponses,
  },
});

export const returnRoute = createRoute({
  method: "post",
  operationId: "returnWorkOrderMaterial",
  path: "/{workspaceId}/orders/{orderId}/materials/return",
  tags: TAGS,
  summary: "Return material from an order",
  description:
    "Brings unused material back into stock, to where it was taken from unless a stock location is named. Never more than was issued. Needs work_order:report.",
  middleware: orderAccess({ work_order: ["report"] }),
  request: { params: orderParam, body: json(returnBody) },
  responses: {
    200: jsonResponse("The stock document", moveResultSchema),
    400: invalid,
    403: denied("work_order:report"),
    404: materialGone,
    ...preflightResponses,
  },
});

export const undoIssueRoute = createRoute({
  method: "post",
  operationId: "undoWorkOrderIssue",
  path: "/{workspaceId}/orders/{orderId}/materials/issues/{documentId}/undo",
  tags: TAGS,
  summary: "Undo your own material issue",
  description:
    "Takes back an issue you posted by hand, within an hour, as a void of its stock document: the stock, lots, the order's quantities and costs come back. A backflush, a return, someone else's issue or one older than an hour answers 403; those are voided by someone with stock:adjust. Needs work_order:report.",
  middleware: orderAccess({ work_order: ["report"] }),
  request: { params: issueDocumentParam, body: json(undoIssueBody) },
  responses: {
    200: jsonResponse("The voided stock document", moveResultSchema),
    400: invalid,
    403: errorResponse(
      "Missing work_order:report, the Production app is off, or it isn't your own issue of the last hour",
    ),
    404: errorResponse(`${NOT_FOUND}, or no such issue on it`),
    ...preflightResponses,
    409: {
      ...preflightResponses[409],
      description:
        "Voided already, or the order is closed or cancelled; or warnings to acknowledge: resend with every code in acknowledgedWarnings",
    },
  },
});

export const scanRoute = createRoute({
  method: "get",
  operationId: "scanWorkOrderMaterial",
  path: "/{workspaceId}/orders/{orderId}/materials/scan",
  tags: TAGS,
  summary: "Look up a scanned label on an order",
  description:
    "Which material of the order a lot or item label is, with a suggested quantity and stock location. Writes nothing. Needs work_order:report.",
  middleware: orderAccess({ work_order: ["report"] }),
  request: { params: orderParam, query: scanQuery },
  responses: {
    200: jsonResponse("What matches", scanResultSchema),
    403: denied("work_order:report"),
    404: gone,
  },
});

export const pickingRoute = createRoute({
  method: "post",
  operationId: "createWorkOrderPickingList",
  path: "/{workspaceId}/orders/{orderId}/materials/picking-list",
  tags: TAGS,
  summary: "Create a picking list for an order",
  description:
    "Makes a transfer draft that brings what the order still needs to the line. Stock at the line and open picking lists are counted first. Needs work_order:read and stock:move.",
  middleware: orderAccess({ work_order: ["read"] }, { stock: ["move"] }),
  request: { params: orderParam, body: json(pickingBody) },
  responses: {
    201: jsonResponse("The transfer draft", pickingResultSchema),
    400: invalid,
    403: denied("work_order:read or stock:move"),
    404: gone,
    409: conflict,
    422: errorResponse("Nothing to pick, or nowhere to bring it"),
  },
});

export const outputRoute = createRoute({
  method: "get",
  operationId: "getWorkOrderOutput",
  path: "/{workspaceId}/orders/{orderId}/output",
  tags: TAGS,
  summary: "Get an order's finished goods",
  description:
    "What is finished, received and waiting, the batch or serial units, and the receipts. Needs work_order:read.",
  middleware: orderAccess({ work_order: ["read"] }),
  request: { params: orderParam },
  responses: {
    200: jsonResponse("The finished goods", orderOutputSchema),
    403: denied("work_order:read"),
    404: gone,
  },
});

export const receiveRoute = createRoute({
  method: "post",
  operationId: "receiveWorkOrderOutput",
  path: "/{workspaceId}/orders/{orderId}/output/receive",
  tags: TAGS,
  summary: "Receive finished goods",
  description:
    "Takes finished pieces into stock, all or in part, and takes the material those pieces used when it is set to be taken by itself. Never more than was reported good. Needs work_order:complete.",
  middleware: orderAccess({ work_order: ["complete"] }),
  request: { params: orderParam, body: json(receiveBody) },
  responses: {
    200: jsonResponse("The receipt", receiveResultSchema),
    400: invalid,
    403: denied("work_order:complete"),
    404: gone,
    ...preflightResponses,
  },
});

export const demandRoute = createRoute({
  method: "get",
  operationId: "listProductionDemand",
  path: "/{workspaceId}/demand",
  tags: TAGS,
  summary: "List what released orders still need",
  description:
    "Still needed per item and site, over every released, running and paused order. Needs work_order:read.",
  middleware: workspaceRead,
  request: { params: workspaceParam, query: demandQuery },
  responses: {
    200: jsonResponse("Items with open demand", demandListSchema),
    400: errorResponse("An invalid filter"),
    403: denied("work_order:read"),
  },
});

export const itemDemandRoute = createRoute({
  method: "get",
  operationId: "getItemProductionDemand",
  path: "/{workspaceId}/demand/{itemId}",
  tags: TAGS,
  summary: "Get the orders that need an item",
  description:
    "Released orders that still need the item, first due first. Orders in projects you can't see count in the total and are not listed. Needs work_order:read.",
  middleware: workspaceRead,
  request: { params: itemParam },
  responses: {
    200: jsonResponse("The open demand", itemDemandSchema),
    403: denied("work_order:read"),
  },
});

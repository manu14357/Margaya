import type { Context, Next } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { createRoute, errorResponse, jsonResponse } from "../openapi";
import { requestHiddenProjectIds } from "../project/visibility";
import { requirePurchasingApp } from "../purchasing/platform";
import { supplierPriceChangesSchema } from "../supplier/response";
import { preflightResponses } from "../utils/posting";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { loadOrder } from "./core";
import {
  createdOrderSchema,
  emailDraftSchema,
  lineDefaultsSchema,
  orderListSchema,
  orderRevisionsSchema,
  orderSchema,
  purchasingDashboardSchema,
  receiptResultSchema,
  releaseCheckSchema,
  releaseResultSchema,
  savedPricesSchema,
  sentEmailSchema,
} from "./response";
import {
  addLinesBody,
  amendBody,
  cancelBody,
  closeBody,
  confirmBody,
  createOrderBody,
  dashboardQuery,
  duplicateBody,
  emailDraftQuery,
  exportOrdersQuery,
  lineDefaultsQuery,
  listOrdersQuery,
  orderLineParam,
  orderParam,
  pdfQuery,
  receiveBody,
  releaseBody,
  sendEmailBody,
  shortCloseBody,
  sortLinesBody,
  updateLineBody,
  updateOrderBody,
  workspaceParam,
} from "./schema";
import { LINE_NOT_FOUND, ORDER_NOT_FOUND } from "./types";

// The routes of purchase orders, mounted under /purchasing. Every one needs
// the Purchasing app on and a permission; an order of a project the caller
// can't see answers 404.

const TAGS = ["Purchasing"];
const APP_OFF = "the Purchasing app is off in this workspace";
const PRICES = "Prices and totals are null when you may not see them.";

/** 404 for an order that is missing, elsewhere, or in a hidden project. */
async function visibleOrder(c: Context, next: Next) {
  const order = await loadOrder(
    db,
    c.get("workspaceId"),
    c.req.param("orderId") ?? "",
  );
  if (
    order.projectId &&
    (await requestHiddenProjectIds(c)).includes(order.projectId)
  ) {
    throw new HTTPException(404, { message: ORDER_NOT_FOUND });
  }
  return next();
}

const access = (permission: Record<string, string[]>) => [
  workspaceAccess.fromParam(),
  requireWorkspacePermission(permission),
  requirePurchasingApp(),
];
const orderAccess = (permission: Record<string, string[]>) => [
  ...access(permission),
  visibleOrder,
];
const json = <Schema>(schema: Schema) => ({
  required: true,
  content: { "application/json": { schema } },
});
const denied = (permission: string) =>
  errorResponse(`Missing ${permission}, or ${APP_OFF}`);
const gone = errorResponse(ORDER_NOT_FOUND);
const lineGone = errorResponse(`${ORDER_NOT_FOUND} or ${LINE_NOT_FOUND}`);
const invalid = errorResponse("An invalid field");
const notNow = errorResponse(
  "The order's status doesn't allow this now (code STATUS_CONFLICT, with the actions it allows)",
);
const order200 = jsonResponse("The order", orderSchema);

// --- reads --------------------------------------------------------------

export const listRoute = createRoute({
  method: "get",
  operationId: "listPurchaseOrders",
  path: "/{workspaceId}/orders",
  tags: TAGS,
  summary: "List purchase orders",
  description: `Purchase orders, newest first, with the next day something is due. Filters: text, status (also open and late), supplier, item, project, site, buyer and order date. ${PRICES} Needs purchase_order:read.`,
  middleware: access({ purchase_order: ["read"] }),
  request: { params: workspaceParam, query: listOrdersQuery },
  responses: {
    200: jsonResponse("A page of orders", orderListSchema),
    400: errorResponse("An invalid filter"),
    403: denied("purchase_order:read"),
  },
});

export const exportRoute = createRoute({
  method: "get",
  operationId: "exportPurchaseOrders",
  path: "/{workspaceId}/orders/export",
  tags: TAGS,
  summary: "Export purchase orders as CSV",
  description:
    "The filtered list as CSV, one row per order line, at most 10,000 rows (X-Margaya-Truncated says when it was cut). Price columns are empty when you may not see prices. Needs purchase_order:read.",
  middleware: access({ purchase_order: ["read"] }),
  request: { params: workspaceParam, query: exportOrdersQuery },
  responses: {
    200: {
      description: "The CSV file",
      content: { "text/csv": { schema: { type: "string" as const } } },
    },
    400: errorResponse("An invalid filter"),
    403: denied("purchase_order:read"),
  },
});

export const dashboardRoute = createRoute({
  method: "get",
  operationId: "getPurchasingDashboard",
  path: "/{workspaceId}/dashboard",
  tags: TAGS,
  summary: "Get the purchasing dashboard",
  description:
    "Open, late and unconfirmed orders, the latest lines, and what was ordered by month and by supplier in each currency. Amounts are null when you may not see prices. Needs purchase_order:read.",
  middleware: access({ purchase_order: ["read"] }),
  request: { params: workspaceParam, query: dashboardQuery },
  responses: {
    200: jsonResponse("The dashboard", purchasingDashboardSchema),
    403: denied("purchase_order:read"),
  },
});

export const getRoute = createRoute({
  method: "get",
  operationId: "getPurchaseOrder",
  path: "/{workspaceId}/orders/{orderId}",
  tags: TAGS,
  summary: "Get a purchase order",
  description: `An order with its lines, receipts, approval and what you may do with it now. ${PRICES} Needs purchase_order:read.`,
  middleware: orderAccess({ purchase_order: ["read"] }),
  request: { params: orderParam },
  responses: {
    200: order200,
    403: denied("purchase_order:read"),
    404: gone,
  },
});

export const revisionsRoute = createRoute({
  method: "get",
  operationId: "listPurchaseOrderRevisions",
  path: "/{workspaceId}/orders/{orderId}/revisions",
  tags: TAGS,
  summary: "List an order's revisions",
  description: `Every release of the order, newest first, with its reason and the lines that changed. ${PRICES} Needs purchase_order:read.`,
  middleware: orderAccess({ purchase_order: ["read"] }),
  request: { params: orderParam },
  responses: {
    200: jsonResponse("The revisions", orderRevisionsSchema),
    403: denied("purchase_order:read"),
    404: gone,
  },
});

export const pdfRoute = createRoute({
  method: "get",
  operationId: "getPurchaseOrderPdf",
  path: "/{workspaceId}/orders/{orderId}/pdf",
  tags: TAGS,
  summary: "Download an order as PDF",
  description:
    "The order for the supplier as a PDF: its last release, a chosen revision, or the order as it stands, marked as a draft. Prices and totals are left off when you may not see them. Needs purchase_order:read.",
  middleware: orderAccess({ purchase_order: ["read"] }),
  request: { params: orderParam, query: pdfQuery },
  responses: {
    200: {
      description: "The PDF file",
      content: {
        "application/pdf": {
          schema: { type: "string" as const, format: "binary" },
        },
      },
    },
    403: denied("purchase_order:read"),
    404: errorResponse("Purchase order or revision not found"),
  },
});

// --- writing ------------------------------------------------------------

export const createOrderRoute = createRoute({
  method: "post",
  operationId: "createPurchaseOrder",
  path: "/{workspaceId}/orders",
  tags: TAGS,
  summary: "Create a draft purchase order",
  description:
    "Creates a draft with the next number. What is left out comes from the supplier: currency, terms, contact, address, and each item's unit, part number and price. Nothing is sent. Needs purchase_order:create.",
  middleware: access({ purchase_order: ["create"] }),
  request: { params: workspaceParam, body: json(createOrderBody) },
  responses: {
    200: jsonResponse("The new order", createdOrderSchema),
    400: invalid,
    403: denied("purchase_order:create"),
    404: errorResponse("Supplier, project or task not found"),
    422: preflightResponses[422],
  },
});

export const updateRoute = createRoute({
  method: "patch",
  operationId: "updatePurchaseOrder",
  path: "/{workspaceId}/orders/{orderId}",
  tags: TAGS,
  summary: "Update a purchase order",
  description:
    "Changes the fields sent. A draft, or a released order opened for changes, takes every field; the supplier and currency stay once it was released. Otherwise only the internal notes, buyer, project, supplier reference and, while goods are still to come, the promised date can change. Needs purchase_order:update.",
  middleware: orderAccess({ purchase_order: ["update"] }),
  request: { params: orderParam, body: json(updateOrderBody) },
  responses: {
    200: order200,
    400: invalid,
    403: denied("purchase_order:update"),
    404: gone,
    409: notNow,
    422: preflightResponses[422],
  },
});

export const deleteRoute = createRoute({
  method: "delete",
  operationId: "deletePurchaseOrder",
  path: "/{workspaceId}/orders/{orderId}",
  tags: TAGS,
  summary: "Delete a draft",
  description:
    "Deletes a draft that was never released; a released order is cancelled or closed instead. The quote it was made from can be ordered again. Needs purchase_order:delete.",
  middleware: orderAccess({ purchase_order: ["delete"] }),
  request: { params: orderParam },
  responses: {
    204: { description: "The draft was deleted" },
    403: denied("purchase_order:delete"),
    404: gone,
    409: notNow,
  },
});

export const duplicateRoute = createRoute({
  method: "post",
  operationId: "duplicatePurchaseOrder",
  path: "/{workspaceId}/orders/{orderId}/duplicate",
  tags: TAGS,
  summary: "Copy an order",
  description:
    "Creates a draft with the same supplier, terms, prices and lines, without dates or receipts. Needs purchase_order:create.",
  middleware: orderAccess({ purchase_order: ["create"] }),
  request: { params: orderParam, body: json(duplicateBody) },
  responses: {
    200: jsonResponse("The new order", createdOrderSchema),
    403: denied("purchase_order:create"),
    404: gone,
    422: preflightResponses[422],
  },
});

export const lineDefaultsRoute = createRoute({
  method: "get",
  operationId: "getPurchaseOrderLineDefaults",
  path: "/{workspaceId}/orders/{orderId}/line-defaults",
  tags: TAGS,
  summary: "Get what a new line starts with",
  description: `The unit, part number and price this supplier has for an item, for the quantity given. ${PRICES} Needs purchase_order:update.`,
  middleware: orderAccess({ purchase_order: ["update"] }),
  request: { params: orderParam, query: lineDefaultsQuery },
  responses: {
    200: jsonResponse("The defaults", lineDefaultsSchema),
    400: errorResponse(
      "Item not found, or no conversion between the units is known",
    ),
    403: denied("purchase_order:update"),
    404: gone,
  },
});

export const addLinesRoute = createRoute({
  method: "post",
  operationId: "addPurchaseOrderLines",
  path: "/{workspaceId}/orders/{orderId}/lines",
  tags: TAGS,
  summary: "Add lines to an order",
  description:
    "Adds lines to a draft, or to a released order opened for changes. Needs purchase_order:update.",
  middleware: orderAccess({ purchase_order: ["update"] }),
  request: { params: orderParam, body: json(addLinesBody) },
  responses: {
    200: order200,
    400: invalid,
    403: denied("purchase_order:update"),
    404: gone,
    409: notNow,
  },
});

export const sortLinesRoute = createRoute({
  method: "put",
  operationId: "sortPurchaseOrderLines",
  path: "/{workspaceId}/orders/{orderId}/lines/order",
  tags: TAGS,
  summary: "Set the order of the lines",
  description: "Names every line once, in order. Needs purchase_order:update.",
  middleware: orderAccess({ purchase_order: ["update"] }),
  request: { params: orderParam, body: json(sortLinesBody) },
  responses: {
    200: order200,
    403: denied("purchase_order:update"),
    404: gone,
    409: notNow,
  },
});

export const updateLineRoute = createRoute({
  method: "patch",
  operationId: "updatePurchaseOrderLine",
  path: "/{workspaceId}/orders/{orderId}/lines/{lineId}",
  tags: TAGS,
  summary: "Update an order line",
  description:
    "Changes the fields sent, in a draft or an order opened for changes. A released order takes a new promised date at any time while goods are still to come. Once something arrived, the item and unit stay and the quantity can't be lowered below what arrived. A line closed short keeps its item, quantity and price. Needs purchase_order:update.",
  middleware: orderAccess({ purchase_order: ["update"] }),
  request: { params: orderLineParam, body: json(updateLineBody) },
  responses: {
    200: order200,
    400: invalid,
    403: denied("purchase_order:update"),
    404: lineGone,
    409: notNow,
  },
});

export const deleteLineRoute = createRoute({
  method: "delete",
  operationId: "deletePurchaseOrderLine",
  path: "/{workspaceId}/orders/{orderId}/lines/{lineId}",
  tags: TAGS,
  summary: "Remove an order line",
  description:
    "Removes a line nothing arrived on, in a draft or an order opened for changes, where a line closed short stays. Needs purchase_order:update.",
  middleware: orderAccess({ purchase_order: ["update"] }),
  request: { params: orderLineParam },
  responses: {
    200: order200,
    403: denied("purchase_order:update"),
    404: lineGone,
    409: notNow,
  },
});

// --- status -------------------------------------------------------------

export const releaseCheckRoute = createRoute({
  method: "get",
  operationId: "checkPurchaseOrderRelease",
  path: "/{workspaceId}/orders/{orderId}/release",
  tags: TAGS,
  summary: "Check a release before it",
  description:
    "Every problem a release would meet, and the approval policy that covers the order. Writes nothing. Needs purchase_order:release.",
  middleware: orderAccess({ purchase_order: ["release"] }),
  request: { params: orderParam },
  responses: {
    200: jsonResponse("The problems", releaseCheckSchema),
    403: denied("purchase_order:release"),
    404: gone,
  },
});

export const releaseRoute = createRoute({
  method: "post",
  operationId: "releasePurchaseOrder",
  path: "/{workspaceId}/orders/{orderId}/release",
  tags: TAGS,
  summary: "Release an order",
  description:
    "Releases a draft, or a released order whose change is finished, as its next revision. When an approval policy covers its total, the approvers are asked first and the order is released once they approve. A change at or below the total already approved needs no new approval. Needs purchase_order:release.",
  middleware: orderAccess({ purchase_order: ["release"] }),
  request: { params: orderParam, body: json(releaseBody) },
  responses: {
    200: jsonResponse("What happened", releaseResultSchema),
    403: denied("purchase_order:release"),
    404: gone,
    ...preflightResponses,
  },
});

const releaseStep = {
  200: order200,
  403: denied("purchase_order:release"),
  404: gone,
  409: notNow,
};
const closeStep = {
  200: order200,
  403: denied("purchase_order:close"),
  404: gone,
  409: notNow,
};

export const withdrawRoute = createRoute({
  method: "post",
  operationId: "withdrawPurchaseOrder",
  path: "/{workspaceId}/orders/{orderId}/withdraw",
  tags: TAGS,
  summary: "Take an order back from approval",
  description:
    "Withdraws the approval request; the order is a draft again, or an open order with its unfinished change. Needs purchase_order:release.",
  middleware: orderAccess({ purchase_order: ["release"] }),
  request: { params: orderParam },
  responses: releaseStep,
});

export const amendRoute = createRoute({
  method: "post",
  operationId: "amendPurchaseOrder",
  path: "/{workspaceId}/orders/{orderId}/amend",
  tags: TAGS,
  summary: "Change a released order",
  description:
    "Opens a released order for changes, with the reason. Nothing can be received until the change is released as the next revision, or dropped. Needs purchase_order:release.",
  middleware: orderAccess({ purchase_order: ["release"] }),
  request: { params: orderParam, body: json(amendBody) },
  responses: releaseStep,
});

export const discardRoute = createRoute({
  method: "post",
  operationId: "discardPurchaseOrderChange",
  path: "/{workspaceId}/orders/{orderId}/discard-change",
  tags: TAGS,
  summary: "Drop an unfinished change",
  description:
    "Puts a released order back to what its last revision says. Receipts and promised dates stay. Needs purchase_order:release.",
  middleware: orderAccess({ purchase_order: ["release"] }),
  request: { params: orderParam },
  responses: releaseStep,
});

export const closeRoute = createRoute({
  method: "post",
  operationId: "closePurchaseOrder",
  path: "/{workspaceId}/orders/{orderId}/close",
  tags: TAGS,
  summary: "Close an order",
  description:
    "Closes a released order. Lines that have not fully arrived warn first (409); nothing more can be received until it is opened again. Needs purchase_order:close.",
  middleware: orderAccess({ purchase_order: ["close"] }),
  request: { params: orderParam, body: json(closeBody) },
  responses: { ...closeStep, 409: preflightResponses[409] },
});

export const cancelRoute = createRoute({
  method: "post",
  operationId: "cancelPurchaseOrder",
  path: "/{workspaceId}/orders/{orderId}/cancel",
  tags: TAGS,
  summary: "Cancel an order",
  description:
    "Cancels an order nothing was received on. Needs purchase_order:close.",
  middleware: orderAccess({ purchase_order: ["close"] }),
  request: { params: orderParam, body: json(cancelBody) },
  responses: closeStep,
});

export const reopenRoute = createRoute({
  method: "post",
  operationId: "reopenPurchaseOrder",
  path: "/{workspaceId}/orders/{orderId}/reopen",
  tags: TAGS,
  summary: "Open an order again",
  description:
    "Opens a closed order at the status its receipts give it, or a cancelled one as a draft. Needs purchase_order:close.",
  middleware: orderAccess({ purchase_order: ["close"] }),
  request: { params: orderParam },
  responses: closeStep,
});

export const shortCloseRoute = createRoute({
  method: "post",
  operationId: "shortClosePurchaseOrderLine",
  path: "/{workspaceId}/orders/{orderId}/lines/{lineId}/short-close",
  tags: TAGS,
  summary: "Close a line short",
  description:
    "Marks that the rest of a line is not coming, or expects it again. A line closed short counts with what arrived. It can't be opened again when the order would then cost more than was approved. Needs purchase_order:close.",
  middleware: orderAccess({ purchase_order: ["close"] }),
  request: { params: orderLineParam, body: json(shortCloseBody) },
  responses: { ...closeStep, 404: lineGone },
});

export const confirmRoute = createRoute({
  method: "post",
  operationId: "confirmPurchaseOrder",
  path: "/{workspaceId}/orders/{orderId}/confirm",
  tags: TAGS,
  summary: "Note the supplier's confirmation",
  description:
    "Writes down that the supplier confirmed the order, for example by phone, with the dates promised. Suppliers can do it themselves with a private link. Needs purchase_order:update.",
  middleware: orderAccess({ purchase_order: ["update"] }),
  request: { params: orderParam, body: json(confirmBody) },
  responses: {
    200: order200,
    400: invalid,
    403: denied("purchase_order:update"),
    404: gone,
    409: notNow,
  },
});

export const savePricesRoute = createRoute({
  method: "post",
  operationId: "savePurchaseOrderPrices",
  path: "/{workspaceId}/orders/{orderId}/save-prices",
  tags: TAGS,
  summary: "Save an order's prices to the supplier",
  description:
    "Keeps the prices of a released order in the supplier's price list, so the next order starts from them. Needs purchase_order:update and supplier:update.",
  middleware: orderAccess({
    purchase_order: ["update"],
    supplier: ["update"],
  }),
  request: { params: orderParam },
  responses: {
    200: jsonResponse("How many prices were saved", savedPricesSchema),
    403: denied("purchase_order:update or supplier:update"),
    404: gone,
    409: errorResponse("The order was never released, or is being changed"),
  },
});

export const previewPricesRoute = createRoute({
  method: "get",
  operationId: "previewPurchaseOrderPrices",
  path: "/{workspaceId}/orders/{orderId}/save-prices",
  tags: TAGS,
  summary: "Preview an order's prices against the supplier's items",
  description:
    "What saving the order's prices would change: each price break, old and new. Writes nothing. Needs purchase_order:update and supplier:update.",
  middleware: orderAccess({
    purchase_order: ["update"],
    supplier: ["update"],
  }),
  request: { params: orderParam },
  responses: {
    200: jsonResponse("The changes", supplierPriceChangesSchema),
    403: denied("purchase_order:update or supplier:update"),
    404: gone,
  },
});

// --- receiving ----------------------------------------------------------

export const receiveRoute = createRoute({
  method: "post",
  operationId: "receivePurchaseOrder",
  path: "/{workspaceId}/orders/{orderId}/receive",
  tags: TAGS,
  summary: "Receive an order",
  description:
    "Books what arrived, all or in part, as a posted inventory receipt. With the Inventory app on it also moves stock, which needs stock:move. More than was ordered is refused above the workspace's tolerance (422) and, by setting, warned about within it (409). With savePrices the received lines' prices go to the supplier's price list too, which needs purchase_order:update and supplier:update. Needs purchase_order:receive.",
  middleware: orderAccess({ purchase_order: ["receive"] }),
  request: { params: orderParam, body: json(receiveBody) },
  responses: {
    200: jsonResponse("The receipt", receiptResultSchema),
    400: invalid,
    403: denied(
      "purchase_order:receive, stock:move, or for savePrices purchase_order:update and supplier:update",
    ),
    404: lineGone,
    ...preflightResponses,
  },
});

// --- email --------------------------------------------------------------

export const emailDraftRoute = createRoute({
  method: "get",
  operationId: "getPurchaseOrderEmail",
  path: "/{workspaceId}/orders/{orderId}/email",
  tags: TAGS,
  summary: "Get the email to the supplier",
  description:
    "Who the order would go to, with a subject and a message to change. Holds no amounts. Needs purchase_order:release.",
  middleware: orderAccess({ purchase_order: ["release"] }),
  request: { params: orderParam, query: emailDraftQuery },
  responses: {
    200: jsonResponse("The email to start from", emailDraftSchema),
    403: denied("purchase_order:release"),
    404: gone,
  },
});

export const sendEmailRoute = createRoute({
  method: "post",
  operationId: "sendPurchaseOrder",
  path: "/{workspaceId}/orders/{orderId}/email",
  tags: TAGS,
  summary: "Email an order to the supplier",
  description:
    "Sends the last release as a PDF, with a private link to confirm it if wanted. The same key never sends twice, and the same people again within two minutes warn first (409). The PDF holds the prices, so the sender must be allowed to see them. Needs purchase_order:release.",
  middleware: orderAccess({ purchase_order: ["release"] }),
  request: { params: orderParam, body: json(sendEmailBody) },
  responses: {
    200: jsonResponse("The order was sent", sentEmailSchema),
    400: invalid,
    403: denied("purchase_order:release, or the right to see prices"),
    404: gone,
    ...preflightResponses,
    429: errorResponse("Too many emails to suppliers in this hour"),
    502: errorResponse("The mail server refused it; nothing was sent"),
  },
});

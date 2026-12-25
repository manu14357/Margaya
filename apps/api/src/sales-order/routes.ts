import { createRoute, errorResponse, jsonResponse } from "../openapi";
import { requireSalesApp } from "../sales/platform";
import { preflightResponses } from "../utils/posting";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import {
  confirmCheckSchema,
  confirmResultSchema,
  createdOrderSchema,
  emailDraftSchema,
  itemDemandSchema,
  lineDefaultsSchema,
  madeSchema,
  orderListSchema,
  orderSchema,
  salesDashboardSchema,
  sentEmailSchema,
  shipmentResultSchema,
} from "./response";
import {
  addLinesBody,
  cancelBody,
  closeBody,
  closeShortBody,
  confirmBody,
  createOrderBody,
  dashboardQuery,
  duplicateBody,
  emailDraftQuery,
  exportOrdersQuery,
  itemParam,
  lineDefaultsQuery,
  listOrdersQuery,
  makeBody,
  orderLineParam,
  orderParam,
  pdfQuery,
  sendEmailBody,
  shipBody,
  shipmentParam,
  sortLinesBody,
  updateLineBody,
  updateOrderBody,
  workspaceParam,
} from "./schema";
import { LINE_NOT_FOUND, ORDER_NOT_FOUND } from "./types";

// The routes of sales orders and the sales dashboard, mounted under /sales.
// Every one needs the Sales app on and a permission.

const TAGS = ["Sales orders"];
const APP_OFF = "the Sales app is off in this workspace";
const PRICES =
  "Prices and totals are null when you may not see sales prices (sales_price:read).";

const access = (permission: Record<string, string[]>) => [
  workspaceAccess.fromParam(),
  requireWorkspacePermission(permission),
  requireSalesApp(),
];
const json = <Schema>(schema: Schema) => ({
  required: true,
  content: { "application/json": { schema } },
});
const pdfFile = {
  description: "The PDF file",
  content: {
    "application/pdf": {
      schema: { type: "string" as const, format: "binary" },
    },
  },
};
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
  operationId: "listSalesOrders",
  path: "/{workspaceId}/orders",
  tags: TAGS,
  summary: "List sales orders",
  description: `Sales orders, newest first, with the next day something is promised for. Filters: text, status (also to_ship, late and to_invoice), customer, item, site, owner and order date. ${PRICES} Needs sales_order:read.`,
  middleware: access({ sales_order: ["read"] }),
  request: { params: workspaceParam, query: listOrdersQuery },
  responses: {
    200: jsonResponse("A page of orders", orderListSchema),
    400: errorResponse("An invalid filter"),
    403: denied("sales_order:read"),
  },
});

export const exportRoute = createRoute({
  method: "get",
  operationId: "exportSalesOrders",
  path: "/{workspaceId}/orders/export",
  tags: TAGS,
  summary: "Export sales orders as CSV",
  description:
    "The filtered list as CSV, one row per order line, at most 10,000 rows (X-Margaya-Truncated says when it was cut). Price columns are empty when you may not see sales prices. Needs sales_order:read.",
  middleware: access({ sales_order: ["read"] }),
  request: { params: workspaceParam, query: exportOrdersQuery },
  responses: {
    200: {
      description: "The CSV file",
      content: { "text/csv": { schema: { type: "string" as const } } },
    },
    400: errorResponse("An invalid filter"),
    403: denied("sales_order:read"),
  },
});

export const dashboardRoute = createRoute({
  method: "get",
  operationId: "getSalesDashboard",
  path: "/{workspaceId}/dashboard",
  tags: TAGS,
  summary: "Get the sales dashboard",
  description:
    "Orders to ship, late lines, how far deals got, and what was shipped and invoiced by month in each currency. Amounts are null when you may not see sales prices. Needs sales_order:read.",
  middleware: access({ sales_order: ["read"] }),
  request: { params: workspaceParam, query: dashboardQuery },
  responses: {
    200: jsonResponse("The dashboard", salesDashboardSchema),
    403: denied("sales_order:read"),
  },
});

export const itemDemandRoute = createRoute({
  method: "get",
  operationId: "getSalesItemDemand",
  path: "/{workspaceId}/items/{itemId}/demand",
  tags: TAGS,
  summary: "Get what open sales orders need of an item",
  description:
    "How much of the item open orders still have to send, soonest first, at most 20 orders. An item nobody ordered answers zero. Needs sales_order:read.",
  middleware: access({ sales_order: ["read"] }),
  request: { params: itemParam },
  responses: {
    200: jsonResponse("The demand", itemDemandSchema),
    403: denied("sales_order:read"),
  },
});

export const getRoute = createRoute({
  method: "get",
  operationId: "getSalesOrder",
  path: "/{workspaceId}/orders/{orderId}",
  tags: TAGS,
  summary: "Get a sales order",
  description: `An order with its lines, the work made for them, shipments, invoices, approval and what you may do with it now. ${PRICES} Needs sales_order:read.`,
  middleware: access({ sales_order: ["read"] }),
  request: { params: orderParam },
  responses: { 200: order200, 403: denied("sales_order:read"), 404: gone },
});

export const pdfRoute = createRoute({
  method: "get",
  operationId: "getSalesOrderPdf",
  path: "/{workspaceId}/orders/{orderId}/pdf",
  tags: TAGS,
  summary: "Download an order confirmation",
  description:
    "The order confirmation for the customer as a PDF; a draft is marked as one. Prices and totals are left off when you may not see them. Needs sales_order:read.",
  middleware: access({ sales_order: ["read"] }),
  request: { params: orderParam, query: pdfQuery },
  responses: { 200: pdfFile, 403: denied("sales_order:read"), 404: gone },
});

export const packingSlipRoute = createRoute({
  method: "get",
  operationId: "getSalesOrderPackingSlip",
  path: "/{workspaceId}/orders/{orderId}/shipments/{documentId}/packing-slip",
  tags: TAGS,
  summary: "Download a packing slip",
  description:
    "The paper for one shipment as a PDF: what is in it, its batch and serial numbers, what was ordered and what is still to come. Never has prices. Needs sales_order:read.",
  middleware: access({ sales_order: ["read"] }),
  request: { params: shipmentParam, query: pdfQuery },
  responses: {
    200: pdfFile,
    403: denied("sales_order:read"),
    404: errorResponse(`${ORDER_NOT_FOUND} or Shipment not found`),
  },
});

// --- writing ------------------------------------------------------------

export const createOrderRoute = createRoute({
  method: "post",
  operationId: "createSalesOrder",
  path: "/{workspaceId}/orders",
  tags: TAGS,
  summary: "Create a draft sales order",
  description:
    "Creates a draft with the next number. What is left out comes from the customer: currency, tax, terms, contact, addresses, and each item's part number and price. Needs sales_order:create.",
  middleware: access({ sales_order: ["create"] }),
  request: { params: workspaceParam, body: json(createOrderBody) },
  responses: {
    200: jsonResponse("The new order", createdOrderSchema),
    400: invalid,
    403: denied("sales_order:create, or the right to see sales prices"),
    404: errorResponse("Customer not found"),
    422: preflightResponses[422],
  },
});

export const updateRoute = createRoute({
  method: "patch",
  operationId: "updateSalesOrder",
  path: "/{workspaceId}/orders/{orderId}",
  tags: TAGS,
  summary: "Update a sales order",
  description:
    "Changes the fields sent. A draft takes every field. Once confirmed, the contact, addresses, site, promised date and customer notes can still change until the order is closed, and the owner, the customer's order number and the internal notes at any time. Needs sales_order:update.",
  middleware: access({ sales_order: ["update"] }),
  request: { params: orderParam, body: json(updateOrderBody) },
  responses: {
    200: order200,
    400: invalid,
    403: denied("sales_order:update"),
    404: gone,
    409: notNow,
    422: preflightResponses[422],
  },
});

export const deleteRoute = createRoute({
  method: "delete",
  operationId: "deleteSalesOrder",
  path: "/{workspaceId}/orders/{orderId}",
  tags: TAGS,
  summary: "Delete a draft",
  description:
    "Deletes a draft; a confirmed order is cancelled or closed instead. The quote it was made from can be ordered again. Needs sales_order:delete.",
  middleware: access({ sales_order: ["delete"] }),
  request: { params: orderParam },
  responses: {
    204: { description: "The draft was deleted" },
    403: denied("sales_order:delete"),
    404: gone,
    409: notNow,
  },
});

export const duplicateRoute = createRoute({
  method: "post",
  operationId: "duplicateSalesOrder",
  path: "/{workspaceId}/orders/{orderId}/duplicate",
  tags: TAGS,
  summary: "Copy an order",
  description:
    "Creates a draft with the same customer, terms, prices and lines, without dates, shipments or the customer's order number. Needs sales_order:create.",
  middleware: access({ sales_order: ["create"] }),
  request: { params: orderParam, body: json(duplicateBody) },
  responses: {
    200: jsonResponse("The new order", createdOrderSchema),
    403: denied("sales_order:create"),
    404: gone,
    422: preflightResponses[422],
  },
});

export const lineDefaultsRoute = createRoute({
  method: "get",
  operationId: "getSalesOrderLineDefaults",
  path: "/{workspaceId}/orders/{orderId}/line-defaults",
  tags: TAGS,
  summary: "Get what a new line starts with",
  description: `The part number and price this customer has for an item, for the quantity given. ${PRICES} Needs sales_order:update.`,
  middleware: access({ sales_order: ["update"] }),
  request: { params: orderParam, query: lineDefaultsQuery },
  responses: {
    200: jsonResponse("The defaults", lineDefaultsSchema),
    400: errorResponse("Item not found"),
    403: denied("sales_order:update"),
    404: gone,
  },
});

export const addLinesRoute = createRoute({
  method: "post",
  operationId: "addSalesOrderLines",
  path: "/{workspaceId}/orders/{orderId}/lines",
  tags: TAGS,
  summary: "Add lines to an order",
  description:
    "Adds lines to a draft or an open order. On an open order the new lines are checked like a confirmation, and the order waits for approval again when it now costs more than was approved. Needs sales_order:update.",
  middleware: access({ sales_order: ["update"] }),
  request: { params: orderParam, body: json(addLinesBody) },
  responses: {
    200: order200,
    400: invalid,
    403: denied("sales_order:update, or the right to see sales prices"),
    404: gone,
    ...preflightResponses,
  },
});

export const sortLinesRoute = createRoute({
  method: "put",
  operationId: "sortSalesOrderLines",
  path: "/{workspaceId}/orders/{orderId}/lines/order",
  tags: TAGS,
  summary: "Set the order of the lines",
  description:
    "Names every line of a draft once, in order. Needs sales_order:update.",
  middleware: access({ sales_order: ["update"] }),
  request: { params: orderParam, body: json(sortLinesBody) },
  responses: {
    200: order200,
    403: denied("sales_order:update"),
    404: gone,
    409: notNow,
  },
});

export const updateLineRoute = createRoute({
  method: "patch",
  operationId: "updateSalesOrderLine",
  path: "/{workspaceId}/orders/{orderId}/lines/{lineId}",
  tags: TAGS,
  summary: "Update an order line",
  description:
    "Changes the fields sent. A draft takes every field; an open order only the promised date and the note. Send unitPrice as null to take the customer's list price again. Needs sales_order:update.",
  middleware: access({ sales_order: ["update"] }),
  request: { params: orderLineParam, body: json(updateLineBody) },
  responses: {
    200: order200,
    400: invalid,
    403: denied("sales_order:update, or the right to see sales prices"),
    404: lineGone,
    409: notNow,
  },
});

export const deleteLineRoute = createRoute({
  method: "delete",
  operationId: "deleteSalesOrderLine",
  path: "/{workspaceId}/orders/{orderId}/lines/{lineId}",
  tags: TAGS,
  summary: "Remove a line of a draft",
  description:
    "Deletes a line of a draft. Once the order has left draft its lines can't be removed (409); close them short with closeSalesOrderLineShort instead. Needs sales_order:update.",
  middleware: access({ sales_order: ["update"] }),
  request: { params: orderLineParam },
  responses: {
    200: order200,
    403: denied("sales_order:update"),
    404: lineGone,
    409: notNow,
  },
});

// --- status -------------------------------------------------------------

const confirmStep = {
  200: order200,
  403: denied("sales_order:confirm"),
  404: gone,
  409: notNow,
};
const closeStep = {
  200: order200,
  403: denied("sales_order:close"),
  404: gone,
  409: notNow,
};

export const confirmCheckRoute = createRoute({
  method: "get",
  operationId: "checkSalesOrderConfirm",
  path: "/{workspaceId}/orders/{orderId}/confirm",
  tags: TAGS,
  summary: "Check an order before confirming it",
  description:
    "Every problem confirming would meet (customer on hold, rules, missing prices or dates, short stock), and the approval policy that covers the order. Writes nothing. Needs sales_order:confirm.",
  middleware: access({ sales_order: ["confirm"] }),
  request: { params: orderParam },
  responses: {
    200: jsonResponse("The problems", confirmCheckSchema),
    403: denied("sales_order:confirm"),
    404: gone,
  },
});

export const confirmRoute = createRoute({
  method: "post",
  operationId: "confirmSalesOrder",
  path: "/{workspaceId}/orders/{orderId}/confirm",
  tags: TAGS,
  summary: "Confirm an order",
  description:
    "Confirms a draft: its lines and prices are fixed from then on. When an approval policy covers its total, the approvers are asked first and the order is confirmed once they approve. Needs sales_order:confirm.",
  middleware: access({ sales_order: ["confirm"] }),
  request: { params: orderParam, body: json(confirmBody) },
  responses: {
    200: jsonResponse("What happened", confirmResultSchema),
    403: denied("sales_order:confirm"),
    404: gone,
    ...preflightResponses,
  },
});

export const withdrawRoute = createRoute({
  method: "post",
  operationId: "withdrawSalesOrder",
  path: "/{workspaceId}/orders/{orderId}/withdraw",
  tags: TAGS,
  summary: "Take an order back from approval",
  description:
    "Withdraws the approval request; the order is a draft again, or an open order whose new lines still wait. Needs sales_order:confirm.",
  middleware: access({ sales_order: ["confirm"] }),
  request: { params: orderParam },
  responses: confirmStep,
});

export const closeRoute = createRoute({
  method: "post",
  operationId: "closeSalesOrder",
  path: "/{workspaceId}/orders/{orderId}/close",
  tags: TAGS,
  summary: "Close an order",
  description:
    "Closes an open order. Lines that have not fully shipped or been invoiced warn first (409); nothing more ships until it is opened again. Needs sales_order:close.",
  middleware: access({ sales_order: ["close"] }),
  request: { params: orderParam, body: json(closeBody) },
  responses: { ...closeStep, 409: preflightResponses[409] },
});

export const cancelRoute = createRoute({
  method: "post",
  operationId: "cancelSalesOrder",
  path: "/{workspaceId}/orders/{orderId}/cancel",
  tags: TAGS,
  summary: "Cancel an order",
  description:
    "Cancels a confirmed order nothing was shipped or invoiced on; a draft is deleted instead. Open tasks and work orders made for it warn first (409) and stay open, unless they are named in cancelWork: those are cancelled in the same step, each with its own right in its own project (work_order:cancel or task:update; 403 without it, 404 when its project is hidden). Its links stop working. Needs sales_order:close.",
  middleware: access({ sales_order: ["close"] }),
  request: { params: orderParam, body: json(cancelBody) },
  responses: {
    ...closeStep,
    403: denied("sales_order:close, or the right to cancel picked work"),
    404: errorResponse(`${ORDER_NOT_FOUND}, or linked work not found`),
    409: preflightResponses[409],
    422: preflightResponses[422],
  },
});

export const reopenRoute = createRoute({
  method: "post",
  operationId: "reopenSalesOrder",
  path: "/{workspaceId}/orders/{orderId}/reopen",
  tags: TAGS,
  summary: "Open an order again",
  description:
    "Opens a closed or cancelled order at the status its shipments give it. Needs sales_order:close.",
  middleware: access({ sales_order: ["close"] }),
  request: { params: orderParam },
  responses: { ...closeStep, 422: preflightResponses[422] },
});

export const closeShortRoute = createRoute({
  method: "post",
  operationId: "closeSalesOrderLineShort",
  path: "/{workspaceId}/orders/{orderId}/lines/{lineId}/close-short",
  tags: TAGS,
  summary: "Close a line short",
  description:
    "Marks that nothing more of a line ships, so the customer pays for what did, or opens it again. A charge nobody invoiced is dropped the same way. Needs sales_order:close.",
  middleware: access({ sales_order: ["close"] }),
  request: { params: orderLineParam, body: json(closeShortBody) },
  responses: { ...closeStep, 404: lineGone },
});

// --- work and shipping --------------------------------------------------

export const makeRoute = createRoute({
  method: "post",
  operationId: "makeSalesOrderLine",
  path: "/{workspaceId}/orders/{orderId}/lines/{lineId}/make",
  tags: TAGS,
  summary: "Start the work for a line",
  description:
    "Makes a work order, a task (from a template if wanted) or a purchase request for a line, linked to the order both ways. More than was ordered warns first (409). Needs sales_order:update, and the right to create it in its project.",
  middleware: access({ sales_order: ["update"] }),
  request: { params: orderLineParam, body: json(makeBody) },
  responses: {
    200: jsonResponse("What was made", madeSchema),
    400: invalid,
    403: denied("sales_order:update, or the right to create it there"),
    404: errorResponse(
      `${ORDER_NOT_FOUND}, ${LINE_NOT_FOUND}, project or template not found`,
    ),
    ...preflightResponses,
  },
});

export const shipRoute = createRoute({
  method: "post",
  operationId: "shipSalesOrder",
  path: "/{workspaceId}/orders/{orderId}/ship",
  tags: TAGS,
  summary: "Ship an order",
  description:
    "Books what leaves, all or in part, as a posted inventory shipment. With the Inventory app on it also moves stock, which needs stock:move; batch and serial items name their lots. More than was ordered is refused above the workspace's tolerance (422) and, by setting, warned about within it (409). Voiding or correcting the shipment takes it back off the order. Needs sales_order:confirm.",
  middleware: access({ sales_order: ["confirm"] }),
  request: { params: orderParam, body: json(shipBody) },
  responses: {
    200: jsonResponse("The shipment", shipmentResultSchema),
    400: invalid,
    403: denied("sales_order:confirm, or stock:move"),
    404: lineGone,
    ...preflightResponses,
  },
});

// --- email --------------------------------------------------------------

export const emailDraftRoute = createRoute({
  method: "get",
  operationId: "getSalesOrderEmail",
  path: "/{workspaceId}/orders/{orderId}/email",
  tags: TAGS,
  summary: "Get the email to the customer",
  description:
    "Who the order confirmation would go to, with a subject and a message to change. Holds no amounts. Needs sales_order:confirm.",
  middleware: access({ sales_order: ["confirm"] }),
  request: { params: orderParam, query: emailDraftQuery },
  responses: {
    200: jsonResponse("The email to start from", emailDraftSchema),
    403: denied("sales_order:confirm"),
    404: gone,
  },
});

export const sendEmailRoute = createRoute({
  method: "post",
  operationId: "sendSalesOrder",
  path: "/{workspaceId}/orders/{orderId}/email",
  tags: TAGS,
  summary: "Email an order confirmation",
  description:
    "Sends the order confirmation as a PDF, with a private link to follow the order if wanted. The same key never sends twice, and the same people again within two minutes warn first (409). The PDF holds the prices, so the sender must be allowed to see them. Needs sales_order:confirm.",
  middleware: access({ sales_order: ["confirm"] }),
  request: { params: orderParam, body: json(sendEmailBody) },
  responses: {
    200: jsonResponse("The order was sent", sentEmailSchema),
    400: invalid,
    403: denied("sales_order:confirm, or the right to see sales prices"),
    404: gone,
    ...preflightResponses,
    429: errorResponse("Too many order emails in this hour"),
    502: errorResponse("The mail server refused it; nothing was sent"),
  },
});

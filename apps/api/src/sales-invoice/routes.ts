import type { Context, Next } from "hono";
import { HTTPException } from "hono/http-exception";
import { requireCustomers } from "../customer/platform";
import { createRoute, errorResponse, jsonResponse } from "../openapi";
import { requestHiddenProjectIds } from "../project/visibility";
import { preflightResponses } from "../utils/posting";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { isInvoiceVisible } from "./queries";
import {
  createdInvoiceSchema,
  emailDraftSchema,
  invoiceListSchema,
  invoiceSchema,
  lineDefaultsSchema,
  orderLinesSchema,
  ordersToInvoiceSchema,
  owedSchema,
  sentEmailSchema,
} from "./response";
import {
  copyBody,
  createInvoiceBody,
  emailBody,
  emailDraftQuery,
  exportInvoicesQuery,
  invoiceLineBody,
  invoiceLineParam,
  invoiceParam,
  lineDefaultsQuery,
  listInvoicesQuery,
  orderLinesParam,
  ordersToInvoiceQuery,
  payBody,
  pdfQuery,
  sendBody,
  summaryQuery,
  updateInvoiceBody,
  updateLineBody,
  voidBody,
  workspaceParam,
} from "./schema";
import { INVOICE_NOT_FOUND, LINE_NOT_FOUND } from "./types";

// The routes of invoices, mounted under /sales. Service jobs are invoiced
// too, so they work while either Sales or Service is on. An invoice of a job
// in a project the caller can't see answers 404.

const TAGS = ["Sales"];
const APP_OFF = "both the Sales and the Service app are off in this workspace";
const PRICES = "Prices and totals are null when you may not see them.";

/** 404 for an invoice that is missing, elsewhere, or of a hidden job. */
async function visibleInvoice(c: Context, next: Next) {
  const reader = {
    workspaceId: c.get("workspaceId") as string,
    hiddenProjectIds: await requestHiddenProjectIds(c),
  };
  if (!(await isInvoiceVisible(reader, c.req.param("invoiceId") ?? ""))) {
    throw new HTTPException(404, { message: INVOICE_NOT_FOUND });
  }
  return next();
}

const access = (action: "create" | "read" | "update" | "send") => [
  workspaceAccess.fromParam(),
  requireWorkspacePermission({ sales_invoice: [action] }),
  requireCustomers(),
];
const invoiceAccess = (action: Parameters<typeof access>[0]) => [
  ...access(action),
  visibleInvoice,
];
const json = <Schema>(schema: Schema) => ({
  required: true,
  content: { "application/json": { schema } },
});
const denied = (permission: string) =>
  errorResponse(`Missing sales_invoice:${permission}, or ${APP_OFF}`);
const gone = errorResponse(INVOICE_NOT_FOUND);
const lineGone = errorResponse(`${INVOICE_NOT_FOUND} or ${LINE_NOT_FOUND}`);
const invalid = errorResponse("An invalid field");
const notNow = errorResponse(
  "The invoice's status doesn't allow this now (code STATUS_CONFLICT, with the actions it allows)",
);
const invoice200 = jsonResponse("The invoice", invoiceSchema);
const overBilled = errorResponse(
  "More than the order holds: a warning to confirm, or a refusal, by the workspace's sales rules",
);

// --- reads --------------------------------------------------------------

export const listRoute = createRoute({
  method: "get",
  operationId: "listSalesInvoices",
  path: "/{workspaceId}/invoices",
  tags: TAGS,
  summary: "List invoices",
  description: `Invoices, newest first. Filters: text, status (also overdue), customer, order, service job and invoice date. ${PRICES} Needs sales_invoice:read.`,
  middleware: access("read"),
  request: { params: workspaceParam, query: listInvoicesQuery },
  responses: {
    200: jsonResponse("A page of invoices", invoiceListSchema),
    400: errorResponse("An invalid filter"),
    403: denied("read"),
  },
});

export const exportRoute = createRoute({
  method: "get",
  operationId: "exportSalesInvoices",
  path: "/{workspaceId}/invoices/export",
  tags: TAGS,
  summary: "Export invoices as CSV",
  description:
    "The filtered list as CSV, one row per invoice line, at most 10,000 rows (X-Margaya-Truncated says when it was cut). Price columns are empty when you may not see prices. Needs sales_invoice:read.",
  middleware: access("read"),
  request: { params: workspaceParam, query: exportInvoicesQuery },
  responses: {
    200: {
      description: "The CSV file",
      content: { "text/csv": { schema: { type: "string" as const } } },
    },
    400: errorResponse("An invalid filter"),
    403: denied("read"),
  },
});

export const summaryRoute = createRoute({
  method: "get",
  operationId: "getSalesInvoicesOwed",
  path: "/{workspaceId}/invoices/summary",
  tags: TAGS,
  summary: "Get what customers owe",
  description:
    "Sent invoices that are not paid, and how much of them is overdue, per currency; of one customer, or of all. Amounts are null when you may not see prices. Needs sales_invoice:read.",
  middleware: access("read"),
  request: { params: workspaceParam, query: summaryQuery },
  responses: {
    200: jsonResponse("What is owed", owedSchema),
    403: denied("read"),
  },
});

export const ordersRoute = createRoute({
  method: "get",
  operationId: "listSalesOrdersToInvoice",
  path: "/{workspaceId}/invoices/orders",
  tags: TAGS,
  summary: "List orders with something to invoice",
  description:
    "Confirmed sales orders that aren't fully invoiced, at most 50, those with goods already shipped first. No prices. Needs sales_invoice:create.",
  middleware: access("create"),
  request: { params: workspaceParam, query: ordersToInvoiceQuery },
  responses: {
    200: jsonResponse("The orders", ordersToInvoiceSchema),
    403: denied("create"),
  },
});

export const orderLinesRoute = createRoute({
  method: "get",
  operationId: "getSalesOrderLinesToInvoice",
  path: "/{workspaceId}/invoices/order-lines/{orderId}",
  tags: TAGS,
  summary: "Get what an order still has to invoice",
  description:
    "The lines of a sales order with what was ordered, shipped and invoiced, and the quantity a new invoice would bill. No prices. Needs sales_invoice:create.",
  middleware: access("create"),
  request: { params: orderLinesParam },
  responses: {
    200: jsonResponse("The order's lines", orderLinesSchema),
    403: denied("create"),
    404: errorResponse("Sales order not found"),
  },
});

export const getRoute = createRoute({
  method: "get",
  operationId: "getSalesInvoice",
  path: "/{workspaceId}/invoices/{invoiceId}",
  tags: TAGS,
  summary: "Get an invoice",
  description: `An invoice with its lines and what you may do with it now. ${PRICES} Needs sales_invoice:read.`,
  middleware: invoiceAccess("read"),
  request: { params: invoiceParam },
  responses: { 200: invoice200, 403: denied("read"), 404: gone },
});

export const pdfRoute = createRoute({
  method: "get",
  operationId: "getSalesInvoicePdf",
  path: "/{workspaceId}/invoices/{invoiceId}/pdf",
  tags: TAGS,
  summary: "Download an invoice as PDF",
  description:
    "The invoice as the customer gets it: a sent one as it was sent, a draft as it stands and marked as a draft. Prices and totals are left off when you may not see them. Needs sales_invoice:read.",
  middleware: invoiceAccess("read"),
  request: { params: invoiceParam, query: pdfQuery },
  responses: {
    200: {
      description: "The PDF file",
      content: {
        "application/pdf": {
          schema: { type: "string" as const, format: "binary" },
        },
      },
    },
    403: denied("read"),
    404: gone,
  },
});

// --- writing a draft ------------------------------------------------------

export const createInvoiceRoute = createRoute({
  method: "post",
  operationId: "createSalesInvoice",
  path: "/{workspaceId}/invoices",
  tags: TAGS,
  summary: "Create a draft invoice",
  description:
    "Creates a draft with the next number: for a sales order (what left so far, or the quantities named, at the order's prices) or for a customer alone. Address, tax, terms and due date come from the order and the customer. What a draft bills counts on its order at once, so nothing is billed twice. Nothing is sent. Needs sales_invoice:create.",
  middleware: access("create"),
  request: { params: workspaceParam, body: json(createInvoiceBody) },
  responses: {
    200: jsonResponse("The new invoice", createdInvoiceSchema),
    400: invalid,
    403: denied("create"),
    404: errorResponse("Sales order or customer not found"),
    ...preflightResponses,
  },
});

export const updateRoute = createRoute({
  method: "patch",
  operationId: "updateSalesInvoice",
  path: "/{workspaceId}/invoices/{invoiceId}",
  tags: TAGS,
  summary: "Update a draft invoice",
  description:
    "Changes the fields sent. Only a draft can change; a sent invoice is voided and made again. Needs sales_invoice:update.",
  middleware: invoiceAccess("update"),
  request: { params: invoiceParam, body: json(updateInvoiceBody) },
  responses: {
    200: invoice200,
    400: invalid,
    403: denied("update"),
    404: gone,
    409: notNow,
  },
});

export const deleteRoute = createRoute({
  method: "delete",
  operationId: "deleteSalesInvoice",
  path: "/{workspaceId}/invoices/{invoiceId}",
  tags: TAGS,
  summary: "Delete a draft invoice",
  description:
    "Deletes a draft; what it billed can be billed again. A sent invoice is voided instead. Needs sales_invoice:update.",
  middleware: invoiceAccess("update"),
  request: { params: invoiceParam },
  responses: {
    204: { description: "The draft was deleted" },
    403: denied("update"),
    404: gone,
    409: notNow,
  },
});

export const lineDefaultsRoute = createRoute({
  method: "get",
  operationId: "getSalesInvoiceLineDefaults",
  path: "/{workspaceId}/invoices/{invoiceId}/line-defaults",
  tags: TAGS,
  summary: "Get what a new line starts with",
  description: `The name, unit, the customer's part number and the customer's price of an item, for the quantity given. ${PRICES} Needs sales_invoice:update.`,
  middleware: invoiceAccess("update"),
  request: { params: invoiceParam, query: lineDefaultsQuery },
  responses: {
    200: jsonResponse("The defaults", lineDefaultsSchema),
    400: errorResponse("Item not found"),
    403: denied("update"),
    404: gone,
  },
});

export const addLineRoute = createRoute({
  method: "post",
  operationId: "addSalesInvoiceLine",
  path: "/{workspaceId}/invoices/{invoiceId}/lines",
  tags: TAGS,
  summary: "Add a line to a draft invoice",
  description:
    "Adds a line for an item or a text. Needs sales_invoice:update, and sales_price:read to name a price.",
  middleware: invoiceAccess("update"),
  request: { params: invoiceParam, body: json(invoiceLineBody) },
  responses: {
    200: invoice200,
    400: invalid,
    403: denied("update"),
    404: gone,
    409: notNow,
  },
});

export const updateLineRoute = createRoute({
  method: "patch",
  operationId: "updateSalesInvoiceLine",
  path: "/{workspaceId}/invoices/{invoiceId}/lines/{lineId}",
  tags: TAGS,
  summary: "Update an invoice line",
  description:
    "Changes the fields sent, in a draft. A line of an order keeps its item. Needs sales_invoice:update, and sales_price:read to change a price.",
  middleware: invoiceAccess("update"),
  request: { params: invoiceLineParam, body: json(updateLineBody) },
  responses: {
    200: invoice200,
    400: invalid,
    403: denied("update"),
    404: lineGone,
    409: notNow,
    422: overBilled,
  },
});

export const deleteLineRoute = createRoute({
  method: "delete",
  operationId: "deleteSalesInvoiceLine",
  path: "/{workspaceId}/invoices/{invoiceId}/lines/{lineId}",
  tags: TAGS,
  summary: "Remove an invoice line",
  description:
    "Removes a line of a draft; what it billed of an order can be billed again. Needs sales_invoice:update.",
  middleware: invoiceAccess("update"),
  request: { params: invoiceLineParam },
  responses: {
    200: invoice200,
    403: denied("update"),
    404: lineGone,
    409: notNow,
  },
});

export const copyRoute = createRoute({
  method: "post",
  operationId: "copySalesInvoice",
  path: "/{workspaceId}/invoices/{invoiceId}/copy",
  tags: TAGS,
  summary: "Copy an invoice",
  description:
    "Creates a draft with the same customer, lines and prices, dated today. It bills the same order or service job again, so it is refused while the first invoice stands. Needs sales_invoice:create.",
  middleware: invoiceAccess("create"),
  request: { params: invoiceParam, body: json(copyBody) },
  responses: {
    200: jsonResponse("The new invoice", createdInvoiceSchema),
    403: denied("create"),
    404: gone,
    ...preflightResponses,
  },
});

// --- sending, paying, voiding -------------------------------------------

const step = {
  200: invoice200,
  400: invalid,
  403: denied("send"),
  404: gone,
  409: notNow,
};

export const sendRoute = createRoute({
  method: "post",
  operationId: "markSalesInvoiceSent",
  path: "/{workspaceId}/invoices/{invoiceId}/send",
  tags: TAGS,
  summary: "Mark a draft as sent",
  description:
    "For an invoice given to the customer by hand or through another tool. From then on it can't change. An invoice without lines is refused (422); a total of zero warns first (409). Needs sales_invoice:send.",
  middleware: invoiceAccess("send"),
  request: { params: invoiceParam, body: json(sendBody) },
  responses: {
    200: invoice200,
    403: denied("send"),
    404: gone,
    ...preflightResponses,
  },
});

export const emailDraftRoute = createRoute({
  method: "get",
  operationId: "getSalesInvoiceEmail",
  path: "/{workspaceId}/invoices/{invoiceId}/email",
  tags: TAGS,
  summary: "Get the email to the customer",
  description:
    "Who the invoice would go to, with a subject and a message to change. Holds no amounts. Needs sales_invoice:send.",
  middleware: invoiceAccess("send"),
  request: { params: invoiceParam, query: emailDraftQuery },
  responses: {
    200: jsonResponse("The email to start from", emailDraftSchema),
    403: denied("send"),
    404: gone,
  },
});

export const emailRoute = createRoute({
  method: "post",
  operationId: "emailSalesInvoice",
  path: "/{workspaceId}/invoices/{invoiceId}/email",
  tags: TAGS,
  summary: "Email an invoice",
  description:
    "Sends the invoice as a PDF. A draft becomes sent; a sent or paid one goes out again as it was. The same key never sends twice, and the same people again within two minutes warn first (409). Needs sales_invoice:send and sales_price:read, because the PDF holds the prices.",
  middleware: invoiceAccess("send"),
  request: { params: invoiceParam, body: json(emailBody) },
  responses: {
    200: jsonResponse("The invoice was sent", sentEmailSchema),
    400: invalid,
    403: denied("send, or the right to see prices"),
    404: gone,
    ...preflightResponses,
    429: errorResponse("Too many invoice emails in this hour"),
    502: errorResponse("The mail server refused it; nothing was sent"),
  },
});

export const payRoute = createRoute({
  method: "post",
  operationId: "markSalesInvoicePaid",
  path: "/{workspaceId}/invoices/{invoiceId}/pay",
  tags: TAGS,
  summary: "Mark an invoice as paid",
  description:
    "By hand, with the day the money came. Needs sales_invoice:send.",
  middleware: invoiceAccess("send"),
  request: { params: invoiceParam, body: json(payBody) },
  responses: step,
});

export const unpayRoute = createRoute({
  method: "post",
  operationId: "markSalesInvoiceUnpaid",
  path: "/{workspaceId}/invoices/{invoiceId}/unpay",
  tags: TAGS,
  summary: "Take a payment back",
  description:
    "For an invoice marked as paid by mistake; it is open again. Needs sales_invoice:send.",
  middleware: invoiceAccess("send"),
  request: { params: invoiceParam },
  responses: step,
});

export const voidRoute = createRoute({
  method: "post",
  operationId: "voidSalesInvoice",
  path: "/{workspaceId}/invoices/{invoiceId}/void",
  tags: TAGS,
  summary: "Void an invoice",
  description:
    "The invoice stays, marked void with the reason, and what it billed can be billed again. A paid one is marked unpaid first. Needs sales_invoice:send.",
  middleware: invoiceAccess("send"),
  request: { params: invoiceParam, body: json(voidBody) },
  responses: step,
});

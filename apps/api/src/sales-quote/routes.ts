import { createRoute, errorResponse, jsonResponse } from "../openapi";
import { requireSalesApp } from "../sales/platform";
import { preflightResponses } from "../utils/posting";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import {
  createdFromQuoteSchema,
  createdQuoteSchema,
  deletedQuoteSchema,
  emailedQuoteSchema,
  quoteComparisonSchema,
  quoteEmailDraftSchema,
  quoteListSchema,
  quoteSchema,
  repricedQuoteSchema,
  sentQuoteSchema,
} from "./response";
import {
  acceptQuoteBody,
  addQuoteLinesBody,
  compareQuery,
  convertQuoteBody,
  copyQuoteBody,
  createQuoteBody,
  emailQuoteBody,
  exportQuotesQuery,
  listQuotesQuery,
  loseQuoteBody,
  quoteEmailDraftQuery,
  quoteLineParam,
  quoteParam,
  quotePdfQuery,
  sendQuoteBody,
  sortQuoteLinesBody,
  updateQuoteBody,
  updateQuoteLineBody,
  workspaceParam,
} from "./schema";
import { QUOTE_LINE_NOT_FOUND, QUOTE_NOT_FOUND } from "./types";

// The routes of sales quotes, mounted under /sales. Every one needs the Sales
// app on and a permission; prices and costs have rights of their own.

const TAGS = ["Sales"];
const APP_OFF = "the Sales app is off in this workspace";
const PRICES =
  "Prices and totals are null without sales_price:read, costs and margins also without cost:read.";

const access = (permission: Record<string, string[]>) => [
  workspaceAccess.fromParam(),
  requireWorkspacePermission(permission),
  requireSalesApp(),
];
const json = <Schema>(schema: Schema) => ({
  required: true,
  content: { "application/json": { schema } },
});
const denied = (permission: string) =>
  errorResponse(`Missing ${permission}, or ${APP_OFF}`);
const gone = errorResponse(QUOTE_NOT_FOUND);
const lineGone = errorResponse(`${QUOTE_NOT_FOUND} or ${QUOTE_LINE_NOT_FOUND}`);
const invalid = errorResponse("An invalid field");
const notNow = errorResponse(
  "The quote's status doesn't allow this now (code STATUS_CONFLICT, with the actions it allows)",
);
const notNowOrWarnings = {
  ...preflightResponses[409],
  description:
    "The quote's status doesn't allow this now (code STATUS_CONFLICT), or warnings to acknowledge: resend with every code in acknowledgedWarnings",
};
const quote200 = jsonResponse("The quote", quoteSchema);

// --- reads --------------------------------------------------------------

export const listRoute = createRoute({
  method: "get",
  operationId: "listSalesQuotes",
  path: "/{workspaceId}/quotes",
  tags: TAGS,
  summary: "List sales quotes",
  description: `Quotes, newest first, each with its latest revision. Filters: text, status, customer, owner, item, the task it is for, and the day it was made. ${PRICES} Needs sales_quote:read.`,
  middleware: access({ sales_quote: ["read"] }),
  request: { params: workspaceParam, query: listQuotesQuery },
  responses: {
    200: jsonResponse("A page of quotes", quoteListSchema),
    400: errorResponse("An invalid filter"),
    403: denied("sales_quote:read"),
  },
});

export const exportRoute = createRoute({
  method: "get",
  operationId: "exportSalesQuotes",
  path: "/{workspaceId}/quotes/export",
  tags: TAGS,
  summary: "Export sales quotes as CSV",
  description:
    "The filtered list as CSV, one row per quantity of a quote line, at most 10,000 rows (X-Margaya-Truncated says when it was cut). Price columns are empty when you may not see sales prices (sales_price:read). Needs sales_quote:read.",
  middleware: access({ sales_quote: ["read"] }),
  request: { params: workspaceParam, query: exportQuotesQuery },
  responses: {
    200: {
      description: "The CSV file",
      content: { "text/csv": { schema: { type: "string" as const } } },
    },
    400: errorResponse("An invalid filter"),
    403: denied("sales_quote:read"),
  },
});

export const getRoute = createRoute({
  method: "get",
  operationId: "getSalesQuote",
  path: "/{workspaceId}/quotes/{quoteId}",
  tags: TAGS,
  summary: "Get a sales quote",
  description: `A quote with its lines and quantities, the customer's answer, its other revisions and what you may do with it now. ${PRICES} Needs sales_quote:read.`,
  middleware: access({ sales_quote: ["read"] }),
  request: { params: quoteParam },
  responses: { 200: quote200, 403: denied("sales_quote:read"), 404: gone },
});

export const compareRoute = createRoute({
  method: "get",
  operationId: "compareSalesQuotes",
  path: "/{workspaceId}/quotes/{quoteId}/compare",
  tags: TAGS,
  summary: "Compare two quotes",
  description: `What changed from the older to the newer of two quotes or revisions: header, lines, quantities and prices. ${PRICES} Needs sales_quote:read.`,
  middleware: access({ sales_quote: ["read"] }),
  request: { params: quoteParam, query: compareQuery },
  responses: {
    200: jsonResponse("The differences", quoteComparisonSchema),
    400: errorResponse("The quote can't be compared with itself"),
    403: denied("sales_quote:read"),
    404: gone,
  },
});

export const pdfRoute = createRoute({
  method: "get",
  operationId: "getSalesQuotePdf",
  path: "/{workspaceId}/quotes/{quoteId}/pdf",
  tags: TAGS,
  summary: "Download a quote as PDF",
  description:
    "The quote for the customer as it was sent, or a draft as it stands, marked as one. Prices and totals are left off when you may not see them. Needs sales_quote:read.",
  middleware: access({ sales_quote: ["read"] }),
  request: { params: quoteParam, query: quotePdfQuery },
  responses: {
    200: {
      description: "The PDF file",
      content: {
        "application/pdf": {
          schema: { type: "string" as const, format: "binary" },
        },
      },
    },
    403: denied("sales_quote:read"),
    404: gone,
  },
});

// --- writing a draft ------------------------------------------------------

export const createQuoteRoute = createRoute({
  method: "post",
  operationId: "createSalesQuote",
  path: "/{workspaceId}/quotes",
  tags: TAGS,
  summary: "Create a draft quote",
  description:
    "Creates a draft with the next number. What is left out comes from the customer: currency, tax, contact, addresses, and each item's price and part number. Nothing is sent. Needs sales_quote:create; naming a price needs sales_price:read, naming a cost cost:read.",
  middleware: access({ sales_quote: ["create"] }),
  request: { params: workspaceParam, body: json(createQuoteBody) },
  responses: {
    200: jsonResponse("The new quote", createdQuoteSchema),
    400: invalid,
    403: denied("sales_quote:create"),
    404: errorResponse("Customer or task not found"),
    ...preflightResponses,
  },
});

export const updateRoute = createRoute({
  method: "patch",
  operationId: "updateSalesQuote",
  path: "/{workspaceId}/quotes/{quoteId}",
  tags: TAGS,
  summary: "Update a quote",
  description:
    "Changes the fields sent. Only a draft takes them all; the owner and the internal notes can change at any time. To change a sent quote, make a revision. Another customer or currency looks the listed prices up again. Needs sales_quote:update.",
  middleware: access({ sales_quote: ["update"] }),
  request: { params: quoteParam, body: json(updateQuoteBody) },
  responses: {
    200: quote200,
    400: invalid,
    403: denied("sales_quote:update"),
    404: gone,
    409: notNowOrWarnings,
    422: preflightResponses[422],
  },
});

export const addLinesRoute = createRoute({
  method: "post",
  operationId: "addSalesQuoteLines",
  path: "/{workspaceId}/quotes/{quoteId}/lines",
  tags: TAGS,
  summary: "Add lines to a quote",
  description:
    "Adds lines at the end of a draft. Prices left out come from the customer's price list, the cost from the item. The sales rules are checked. Needs sales_quote:update.",
  middleware: access({ sales_quote: ["update"] }),
  request: { params: quoteParam, body: json(addQuoteLinesBody) },
  responses: {
    200: quote200,
    400: invalid,
    403: denied("sales_quote:update"),
    404: gone,
    409: notNowOrWarnings,
    422: preflightResponses[422],
  },
});

export const sortLinesRoute = createRoute({
  method: "put",
  operationId: "sortSalesQuoteLines",
  path: "/{workspaceId}/quotes/{quoteId}/lines/order",
  tags: TAGS,
  summary: "Reorder a quote's lines",
  description:
    "Names every line of a draft once, in the new order. Needs sales_quote:update.",
  middleware: access({ sales_quote: ["update"] }),
  request: { params: quoteParam, body: json(sortQuoteLinesBody) },
  responses: {
    200: quote200,
    400: invalid,
    403: denied("sales_quote:update"),
    404: gone,
    409: notNow,
  },
});

export const updateLineRoute = createRoute({
  method: "patch",
  operationId: "updateSalesQuoteLine",
  path: "/{workspaceId}/quotes/{quoteId}/lines/{lineId}",
  tags: TAGS,
  summary: "Update a quote line",
  description:
    "Changes the fields sent on a draft's line. A new quantity looks up a listed price again; a typed price stays. The sales rules are checked. Needs sales_quote:update.",
  middleware: access({ sales_quote: ["update"] }),
  request: { params: quoteLineParam, body: json(updateQuoteLineBody) },
  responses: {
    200: quote200,
    400: invalid,
    403: denied("sales_quote:update"),
    404: lineGone,
    409: notNowOrWarnings,
    422: preflightResponses[422],
  },
});

export const deleteLineRoute = createRoute({
  method: "delete",
  operationId: "deleteSalesQuoteLine",
  path: "/{workspaceId}/quotes/{quoteId}/lines/{lineId}",
  tags: TAGS,
  summary: "Remove a quote line",
  description: "Removes a line of a draft. Needs sales_quote:update.",
  middleware: access({ sales_quote: ["update"] }),
  request: { params: quoteLineParam },
  responses: {
    200: quote200,
    403: denied("sales_quote:update"),
    404: lineGone,
    409: notNow,
  },
});

export const repriceRoute = createRoute({
  method: "post",
  operationId: "repriceSalesQuote",
  path: "/{workspaceId}/quotes/{quoteId}/reprice",
  tags: TAGS,
  summary: "Update a quote's listed prices",
  description:
    "Looks up today's price list for every price of a draft that came from one, or that has none, and fills in missing costs. Typed prices stay. Needs sales_quote:update.",
  middleware: access({ sales_quote: ["update"] }),
  request: { params: quoteParam },
  responses: {
    200: jsonResponse("How many prices changed", repricedQuoteSchema),
    403: denied("sales_quote:update"),
    404: gone,
    409: notNow,
  },
});

export const deleteRoute = createRoute({
  method: "delete",
  operationId: "deleteSalesQuote",
  path: "/{workspaceId}/quotes/{quoteId}",
  tags: TAGS,
  summary: "Delete a draft quote",
  description:
    "Deletes a draft. The revision it was meant to replace stands again; its links stay off. Needs sales_quote:delete.",
  middleware: access({ sales_quote: ["delete"] }),
  request: { params: quoteParam },
  responses: {
    200: jsonResponse("Deleted", deletedQuoteSchema),
    403: denied("sales_quote:delete"),
    404: gone,
    409: notNow,
  },
});

// --- sending ----------------------------------------------------------------

export const emailDraftRoute = createRoute({
  method: "get",
  operationId: "getSalesQuoteEmailDraft",
  path: "/{workspaceId}/quotes/{quoteId}/email-draft",
  tags: TAGS,
  summary: "Get the draft email of a quote",
  description:
    "The recipient, subject and text to start from, and whether email is set up. Needs sales_quote:send.",
  middleware: access({ sales_quote: ["send"] }),
  request: { params: quoteParam, query: quoteEmailDraftQuery },
  responses: {
    200: jsonResponse("The draft", quoteEmailDraftSchema),
    403: denied("sales_quote:send"),
    404: gone,
  },
});

export const sendRoute = createRoute({
  method: "post",
  operationId: "sendSalesQuote",
  path: "/{workspaceId}/quotes/{quoteId}/send",
  tags: TAGS,
  summary: "Send a quote",
  description:
    "Fixes what the quote says and marks it sent; with email it goes out with its PDF and a private link, with link you get a link to pass on. The customer, the prices and the sales rules are checked first. If the email fails the quote is still sent (emailed is false). Needs sales_quote:send and sales_price:read.",
  middleware: access({ sales_quote: ["send"], sales_price: ["read"] }),
  request: { params: quoteParam, body: json(sendQuoteBody) },
  responses: {
    200: jsonResponse("Sent", sentQuoteSchema),
    400: invalid,
    403: denied("sales_quote:send or sales_price:read"),
    404: gone,
    409: notNowOrWarnings,
    422: preflightResponses[422],
    429: errorResponse("Too many quote emails this hour"),
  },
});

export const emailRoute = createRoute({
  method: "post",
  operationId: "emailSalesQuote",
  path: "/{workspaceId}/quotes/{quoteId}/email",
  tags: TAGS,
  summary: "Email a sent quote again",
  description:
    "Sends the quote as it was sent, with its PDF and, if wanted, a new private link. Nothing else changes. Needs sales_quote:send and sales_price:read.",
  middleware: access({ sales_quote: ["send"], sales_price: ["read"] }),
  request: { params: quoteParam, body: json(emailQuoteBody) },
  responses: {
    200: jsonResponse("Sent", emailedQuoteSchema),
    400: invalid,
    403: denied("sales_quote:send or sales_price:read"),
    404: gone,
    409: notNow,
    422: preflightResponses[422],
    429: errorResponse("Too many quote emails this hour"),
    502: errorResponse("The mail server refused the email; nothing was sent"),
  },
});

// --- the answer, and after ----------------------------------------------------

export const acceptRoute = createRoute({
  method: "post",
  operationId: "acceptSalesQuote",
  path: "/{workspaceId}/quotes/{quoteId}/accept",
  tags: TAGS,
  summary: "Record that the customer accepted",
  description:
    "Writes down which lines the customer took, each with one quantity. Prices come from what was sent. An answered or expired quote answers 409. Needs sales_quote:send.",
  middleware: access({ sales_quote: ["send"] }),
  request: { params: quoteParam, body: json(acceptQuoteBody) },
  responses: {
    200: quote200,
    400: invalid,
    403: denied("sales_quote:send"),
    404: gone,
    409: notNow,
  },
});

export const loseRoute = createRoute({
  method: "post",
  operationId: "loseSalesQuote",
  path: "/{workspaceId}/quotes/{quoteId}/lose",
  tags: TAGS,
  summary: "Record that the quote was lost",
  description:
    "Closes a sent or expired quote the customer didn't take, with a reason if you like. Needs sales_quote:send.",
  middleware: access({ sales_quote: ["send"] }),
  request: { params: quoteParam, body: json(loseQuoteBody) },
  responses: {
    200: quote200,
    400: invalid,
    403: denied("sales_quote:send"),
    404: gone,
    409: notNow,
  },
});

export const reviseRoute = createRoute({
  method: "post",
  operationId: "reviseSalesQuote",
  path: "/{workspaceId}/quotes/{quoteId}/revise",
  tags: TAGS,
  summary: "Make a new revision",
  description:
    "Creates a draft under the same number with the same lines and prices. The quote becomes replaced and its links stop working at once. Not possible while an order made from it stands. Needs sales_quote:create and sales_quote:update.",
  middleware: access({ sales_quote: ["create", "update"] }),
  request: { params: quoteParam },
  responses: {
    200: jsonResponse("The new revision", createdQuoteSchema),
    403: denied("sales_quote:create or sales_quote:update"),
    404: gone,
    409: notNow,
  },
});

export const copyRoute = createRoute({
  method: "post",
  operationId: "copySalesQuote",
  path: "/{workspaceId}/quotes/{quoteId}/copy",
  tags: TAGS,
  summary: "Copy a quote",
  description:
    "Creates a draft with a new number for the same customer, with the same lines and prices. Needs sales_quote:create.",
  middleware: access({ sales_quote: ["create"] }),
  request: { params: quoteParam, body: json(copyQuoteBody) },
  responses: {
    200: jsonResponse("The new quote", createdQuoteSchema),
    403: denied("sales_quote:create"),
    404: gone,
    ...preflightResponses,
  },
});

export const cancelRoute = createRoute({
  method: "post",
  operationId: "cancelSalesQuote",
  path: "/{workspaceId}/quotes/{quoteId}/cancel",
  tags: TAGS,
  summary: "Cancel a quote",
  description:
    "Takes a sent quote back; its links stop working. Not possible while an order made from it stands. A draft is deleted instead. Needs sales_quote:update.",
  middleware: access({ sales_quote: ["update"] }),
  request: { params: quoteParam },
  responses: {
    200: quote200,
    403: denied("sales_quote:update"),
    404: gone,
    409: notNow,
  },
});

export const convertRoute = createRoute({
  method: "post",
  operationId: "convertSalesQuote",
  path: "/{workspaceId}/quotes/{quoteId}/convert",
  tags: TAGS,
  summary: "Make an order from a quote",
  description:
    "Creates a draft order with the lines, quantities and prices the customer accepted. One live order per quote: 409 while there is one. Needs sales_quote:send and sales_order:create.",
  middleware: access({ sales_quote: ["send"], sales_order: ["create"] }),
  request: { params: quoteParam, body: json(convertQuoteBody) },
  responses: {
    200: jsonResponse("The new order", createdFromQuoteSchema),
    403: denied("sales_quote:send or sales_order:create"),
    404: gone,
    409: notNow,
    422: preflightResponses[422],
  },
});

import { aiErrorResponse, aiStreamResponse } from "../ai/sse";
import { createRoute, errorResponse, jsonResponse, z } from "../openapi";
import { requirePlanningApp } from "../planning/platform";
import { requirePurchasingApp } from "../purchasing/platform";
import { requireSalesApp } from "../sales/platform";
import { requireScheduleApp } from "../schedule/platform";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { operationAccess, workOrderAccess } from "../work-order/access";
import { aiHelp } from "./ask";
import {
  forecastSuggestionSchema,
  quoteChecklistSchema,
  requestTopicsSchema,
  similarQuotesSchema,
} from "./response";
import {
  actionParam,
  deliveryBody,
  operationParam,
  purchaseOrderParam,
  quoteParam,
  requestCheckBody,
  rfqParam,
  suggestionBody,
  suggestionQuery,
  supplierParam,
  wordsBody,
  workOrderParam,
  workspaceParam,
} from "./schema";

// AI help in Sales, Purchasing, Planning and Scheduling, mounted under
// /ai-commercial. Each route asks for the right to do what it helps with,
// and none of them saves or sends anything.

const TAGS = ["AI"];

type Permission = Record<string, string[]>;
const planning = (permission: Permission) => [
  workspaceAccess.fromParam(),
  requireWorkspacePermission(permission),
  requirePlanningApp(),
];
const sales = (permission: Permission) => [
  workspaceAccess.fromParam(),
  requireWorkspacePermission(permission),
  requireSalesApp(),
];
const purchasing = (permission: Permission) => [
  workspaceAccess.fromParam(),
  requireWorkspacePermission(permission),
  requirePurchasingApp(),
];

const json = <Schema>(schema: Schema) => ({
  required: true,
  content: { "application/json": { schema } },
});
const words = json(wordsBody);
const denied = (permission: string) =>
  errorResponse(`Missing ${permission}, or the app is off in this workspace`);
const refusals = (permission: string) => ({
  403: aiErrorResponse(
    `AI is off here (AI_DISABLED), the data may not leave (AI_ROUTE_BLOCKED), or missing ai:use or ${permission}`,
  ),
  409: aiErrorResponse("No AI provider is set up (AI_NOT_CONFIGURED)"),
  429: aiErrorResponse("AI_BUDGET_EXCEEDED or AI_RATE_LIMITED"),
});
const written = (description: string) =>
  aiStreamResponse(description, {
    unknownNumbers: z.array(z.string()).openapi({
      description:
        "Numbers in the text that are not among the facts it was written from.",
    }),
  });
const FACTS =
  "The facts are worked out by code; the model only words them. Nothing is saved.";

// --- Planning and scheduling ------------------------------------------------

export const explainActionRoute = createRoute({
  method: "post",
  operationId: "aiExplainPlanningAction",
  path: "/{workspaceId}/planning/actions/{actionId}/explain",
  tags: TAGS,
  summary: "Explain a planning suggestion",
  description: `Why planning suggests this line of the worklist, in a few sentences. Orders the caller can't see, or that AI may not read, stay unnamed. ${FACTS} Needs planning:read and ai:use.`,
  middleware: [...planning({ planning: ["read"] }), ...aiHelp("planning")],
  request: { params: actionParam, body: words },
  responses: {
    200: written("The explanation."),
    404: errorResponse("Unknown suggestion"),
    ...refusals("planning:read"),
  },
});

export const explainDeliveryRoute = createRoute({
  method: "post",
  operationId: "aiExplainDeliveryDate",
  path: "/{workspaceId}/planning/delivery/explain",
  tags: TAGS,
  summary: "Explain a delivery date",
  description: `Where the earliest delivery date of a quantity comes from, in a few sentences. ${FACTS} Needs planning:read and ai:use.`,
  middleware: [...planning({ planning: ["read"] }), ...aiHelp("planning")],
  request: { params: workspaceParam, body: json(deliveryBody) },
  responses: {
    200: written("The explanation."),
    400: errorResponse("An invalid field"),
    404: errorResponse("Unknown item"),
    ...refusals("planning:read"),
  },
});

export const forecastSuggestionRoute = createRoute({
  method: "get",
  operationId: "suggestExpectedDemand",
  path: "/{workspaceId}/planning/forecast-suggestion",
  tags: TAGS,
  summary: "Suggest expected demand for an item",
  description:
    "Weekly numbers from the sales orders of past weeks: a moving average, exponential smoothing or the same week of last year, whichever was closest in the past. Calculated, no AI. Saves nothing: save the weeks you want with the expected demand route. Needs planning:read.",
  middleware: planning({ planning: ["read"] }),
  request: { params: workspaceParam, query: suggestionQuery },
  responses: {
    200: jsonResponse("The suggestion", forecastSuggestionSchema),
    400: errorResponse("An invalid field"),
    403: denied("planning:read"),
    404: errorResponse("Unknown item or site"),
  },
});

export const explainForecastRoute = createRoute({
  method: "post",
  operationId: "aiExplainExpectedDemand",
  path: "/{workspaceId}/planning/forecast-suggestion/explain",
  tags: TAGS,
  summary: "Explain a suggested demand",
  description: `How the suggested numbers were worked out and how good they are, in a few sentences. ${FACTS} Needs planning:read and ai:use.`,
  middleware: [...planning({ planning: ["read"] }), ...aiHelp("planning")],
  request: { params: workspaceParam, body: json(suggestionBody) },
  responses: {
    200: written("The explanation."),
    400: errorResponse("An invalid field"),
    404: errorResponse("Unknown item or site"),
    ...refusals("planning:read"),
  },
});

export const explainOperationRoute = createRoute({
  method: "post",
  operationId: "aiExplainScheduledOperation",
  path: "/{workspaceId}/scheduling/operations/{operationId}/explain",
  tags: TAGS,
  summary: "Explain when an operation is planned",
  description: `What holds an operation back and what that means for its order, in a few sentences. Names no people. ${FACTS} Needs schedule:read, work_order:read and ai:use.`,
  middleware: [
    operationAccess(),
    requireWorkspacePermission({ schedule: ["read"], work_order: ["read"] }),
    requireScheduleApp(),
    ...aiHelp("scheduling"),
  ],
  request: { params: operationParam, body: words },
  responses: {
    200: written("The explanation."),
    404: errorResponse("Unknown operation, or one you can't see"),
    ...refusals("schedule:read"),
  },
});

export const explainChangeRoute = createRoute({
  method: "post",
  operationId: "aiExplainScheduleChange",
  path: "/{workspaceId}/scheduling/orders/{orderId}/what-if/explain",
  tags: TAGS,
  summary: "Explain what moving an order first would change",
  description: `Tries the plan with this order first, as the what-if does, and says in a few sentences which orders move. ${FACTS} Needs schedule:update, work_order:read and ai:use.`,
  middleware: [
    workOrderAccess(),
    requireWorkspacePermission({ schedule: ["update"], work_order: ["read"] }),
    requireScheduleApp(),
    ...aiHelp("scheduling"),
  ],
  request: { params: workOrderParam, body: words },
  responses: {
    200: written("The explanation."),
    404: errorResponse("Unknown work order, or one you can't see"),
    ...refusals("schedule:update"),
  },
});

// --- Sales ------------------------------------------------------------------

export const similarQuotesRoute = createRoute({
  method: "get",
  operationId: "listSimilarQuotes",
  path: "/{workspaceId}/quotes/{quoteId}/similar",
  tags: TAGS,
  summary: "Find similar past quotes",
  description:
    "Up to five earlier quotes with the same item, the same customer part number or the same words in a line, and how they ended. Found by code, no AI. Prices are null without sales_price:read. Needs sales_quote:read.",
  middleware: sales({ sales_quote: ["read"] }),
  request: { params: quoteParam },
  responses: {
    200: jsonResponse("The quotes, the closest first", similarQuotesSchema),
    403: denied("sales_quote:read"),
    404: errorResponse("Unknown quote"),
  },
});

export const quoteChecklistRoute = createRoute({
  method: "get",
  operationId: "getQuoteChecklist",
  path: "/{workspaceId}/quotes/{quoteId}/checklist",
  tags: TAGS,
  summary: "Get what a quote still leaves open",
  description:
    "Which parts of the quote are filled in and which are not. Checked by code, no AI. Needs sales_quote:read.",
  middleware: sales({ sales_quote: ["read"] }),
  request: { params: quoteParam },
  responses: {
    200: jsonResponse("The checklist", quoteChecklistSchema),
    403: denied("sales_quote:read"),
    404: errorResponse("Unknown quote"),
  },
});

export const checkRequestRoute = createRoute({
  method: "post",
  operationId: "aiCheckQuoteRequest",
  path: "/{workspaceId}/quotes/{quoteId}/request-check",
  tags: TAGS,
  summary: "Check what a customer's request leaves out",
  description:
    "Reads the request (pasted, or the quote's request task) and says for each usual topic whether it is stated, with the words that state it. A topic counts as stated only when those words are in the request. Needs sales_quote:update and ai:use.",
  middleware: [...sales({ sales_quote: ["update"] }), ...aiHelp("sales")],
  request: { params: quoteParam, body: json(requestCheckBody) },
  responses: {
    200: jsonResponse("The topics", requestTopicsSchema),
    404: errorResponse("Unknown quote"),
    ...refusals("sales_quote:update"),
  },
});

const draftDescription = (text: string, right: string) =>
  `${text} The prompt holds no prices, costs or internal notes. A person edits the text; nothing is saved or sent. Needs ${right} and ai:use.`;

export const draftCoverRoute = createRoute({
  method: "post",
  operationId: "aiDraftQuoteCover",
  path: "/{workspaceId}/quotes/{quoteId}/cover",
  tags: TAGS,
  summary: "Draft the message for a quote",
  description: draftDescription(
    "The text of the email a quote is sent with.",
    "sales_quote:send",
  ),
  middleware: [...sales({ sales_quote: ["send"] }), ...aiHelp("sales")],
  request: { params: quoteParam, body: words },
  responses: {
    200: written("The message."),
    404: errorResponse("Unknown quote"),
    ...refusals("sales_quote:send"),
  },
});

export const draftScopeRoute = createRoute({
  method: "post",
  operationId: "aiDraftQuoteScope",
  path: "/{workspaceId}/quotes/{quoteId}/scope",
  tags: TAGS,
  summary: "Draft the scope of a quote",
  description: draftDescription(
    "What a quote covers and what it doesn't, for its notes to the customer.",
    "sales_quote:update",
  ),
  middleware: [...sales({ sales_quote: ["update"] }), ...aiHelp("sales")],
  request: { params: quoteParam, body: words },
  responses: {
    200: written("The scope."),
    404: errorResponse("Unknown quote"),
    ...refusals("sales_quote:update"),
  },
});

// --- Purchasing -------------------------------------------------------------

export const compareQuotesRoute = createRoute({
  method: "post",
  operationId: "aiCompareSupplierQuotes",
  path: "/{workspaceId}/rfqs/{rfqId}/compare",
  tags: TAGS,
  summary: "Compare supplier quotes in words",
  description: `What speaks for and against each supplier's answer. Prices are among the facts only when the caller sees purchase prices. ${FACTS} Needs rfq:read and ai:use.`,
  middleware: [...purchasing({ rfq: ["read"] }), ...aiHelp("purchasing")],
  request: { params: rfqParam, body: words },
  responses: {
    200: written("The comparison."),
    404: errorResponse("Unknown request for quotes"),
    ...refusals("rfq:read"),
  },
});

export const lateMessageRoute = createRoute({
  method: "post",
  operationId: "aiDraftLateOrderMessage",
  path: "/{workspaceId}/purchase-orders/{orderId}/late-message",
  tags: TAGS,
  summary: "Draft a message about a late order",
  description:
    "A message to the supplier that names the late lines and asks for a new date. The prompt holds no prices. A person edits and sends it. Needs purchase_order:release and ai:use.",
  middleware: [
    ...purchasing({ purchase_order: ["release"] }),
    ...aiHelp("purchasing"),
  ],
  request: { params: purchaseOrderParam, body: words },
  responses: {
    200: written("The message."),
    404: errorResponse("Unknown purchase order, or one you can't see"),
    ...refusals("purchase_order:release"),
  },
});

export const supplierReviewRoute = createRoute({
  method: "post",
  operationId: "aiSummarizeSupplierRecord",
  path: "/{workspaceId}/suppliers/{supplierId}/review",
  tags: TAGS,
  summary: "Summarise a supplier's record",
  description: `Quality, punctuality and open orders of a supplier over six quarters, with questions for a review. Orders are read with purchase_order:read, the quality record with quality_issue:read while Quality is on. Holds no prices. ${FACTS} Needs supplier:read and ai:use.`,
  middleware: [...purchasing({ supplier: ["read"] }), ...aiHelp("purchasing")],
  request: { params: supplierParam, body: words },
  responses: {
    200: written("The summary."),
    404: errorResponse("Unknown supplier"),
    ...refusals("supplier:read"),
  },
});

import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
  type z,
} from "../openapi";
import { maySeePrices, requirePurchasingApp } from "../purchasing/platform";
import { preflightResponses } from "../utils/posting";
import {
  hasWorkspacePermission,
  requireWorkspacePermission,
  workspacePermissionChecker,
} from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { loadQuote, loadQuoteLines, lockQuote } from "./core";
import "./records";
import { previewSupplierPrices } from "../supplier/lookup";
import { supplierPriceChangesSchema } from "../supplier/response";
import {
  chooseWinners,
  orderQuote,
  orderRfq,
  quotePriceInputs,
  saveQuotePrices,
} from "./orders";
import "./pdf";
import {
  addQuoteLine,
  changeQuoteStatus,
  createQuote,
  deleteQuote,
  deleteQuoteLine,
  updateQuote,
  updateQuoteLine,
} from "./quotes";
import {
  compareRfq,
  getQuote,
  getRfq,
  listQuotes,
  listRfqs,
  type Viewer,
} from "./read";
import {
  comparisonSchema,
  createdOrdersSchema,
  deletedSchema,
  quoteListSchema,
  quoteSchema,
  rfqListSchema,
  rfqSchema,
  savedPricesSchema,
  sentQuotesSchema,
} from "./response";
import {
  addRfqLine,
  addRfqSupplier,
  changeRfqStatus,
  createRfq,
  deleteRfq,
  deleteRfqLine,
  duplicateRfq,
  removeRfqSupplier,
  updateRfq,
  updateRfqLine,
} from "./rfqs";
import { runWrite } from "./run";
import {
  addSupplierBody,
  createQuoteBody,
  createRfqBody,
  listQuotesQuery,
  listRfqsQuery,
  orderQuoteBody,
  orderRfqBody,
  quoteActionBody,
  quoteLineBody,
  quoteLineParam,
  quoteParam,
  rfqActionBody,
  rfqLineBody,
  rfqLineParam,
  rfqParam,
  rfqSupplierParam,
  sendBody,
  updateQuoteBody,
  updateRfqBody,
  winnersBody,
  workspaceParam,
} from "./schema";
import { type SentQuote, sendQuote, sendRfq } from "./send";
import { QUOTE_NOT_FOUND, RFQ_NOT_FOUND } from "./types";

// Requests for quote and supplier quotes. Mounted under /purchasing. Reading
// needs rfq:read; prices are null unless the caller may see purchase prices.

const TAGS = ["Purchasing"];
const REFUSED = "Missing permission, or the Purchasing app is off";

type Variables = BaseVariables & { workspaceId: string };
type PermissionMap = Record<string, string[]>;

const needs = (permission: PermissionMap) => [
  workspaceAccess.fromParam(),
  requirePurchasingApp(),
  requireWorkspacePermission(permission),
];
const json = <T extends z.ZodType>(schema: T) => ({
  required: true,
  content: { "application/json": { schema } },
});

const CREATE = { rfq: ["create"] };
const UPDATE = { rfq: ["update"] };
const DELETE = { rfq: ["delete"] };
const SEND = { rfq: ["send"] };
const ORDER = { rfq: ["send"], purchase_order: ["create"] };

const readRefusals = { 403: errorResponse(REFUSED) };
const rfqRefusals = {
  ...readRefusals,
  404: errorResponse(RFQ_NOT_FOUND),
};
const quoteRefusals = {
  ...readRefusals,
  404: errorResponse(QUOTE_NOT_FOUND),
};
const writeRefusals = {
  400: errorResponse("An invalid field"),
  409: errorResponse("Not while it has this status"),
  422: errorResponse("A rule blocks it; the message says which"),
};

export async function viewerOf(c: Context): Promise<Viewer> {
  const [prices, can] = await Promise.all([
    maySeePrices(c),
    workspacePermissionChecker(c),
  ]);
  return { prices, can };
}

const actorOf = (c: Context) => ({
  workspaceId: c.get("workspaceId") as string,
  userId: c.get("userId") as string,
});

/** Whoever can't read prices can't write them either. */
async function assertPrices(c: Context) {
  if (!(await maySeePrices(c))) {
    throw new HTTPException(403, {
      message: "You can't see purchase prices, so you can't change them",
    });
  }
}

async function assertSavesPrices(c: Context) {
  if (!(await hasWorkspacePermission(c, { supplier: ["update"] }))) {
    throw new HTTPException(403, {
      message: "Saving prices to suppliers needs supplier:update",
    });
  }
}

/** A supplier's link opens its prices, so only who may see them gets it. */
async function sentAnswer(c: Context, sent: readonly SentQuote[]) {
  const prices = await maySeePrices(c);
  return { sent: sent.map((row) => (prices ? row : { ...row, url: null })) };
}

async function rfqAnswer(c: Context, rfqId: string) {
  return getRfq(c.get("workspaceId"), rfqId, await viewerOf(c));
}
async function quoteAnswer(c: Context, quoteId: string) {
  return getQuote(c.get("workspaceId"), quoteId, await viewerOf(c));
}

// ---- requests ----

const listRfqsRoute = createRoute({
  method: "get",
  operationId: "listRfqs",
  path: "/{workspaceId}/rfqs",
  tags: TAGS,
  summary: "List requests for quote",
  description: "Newest first, a page at a time. Needs rfq:read.",
  middleware: needs({ rfq: ["read"] }),
  request: { params: workspaceParam, query: listRfqsQuery },
  responses: {
    200: jsonResponse("One page, newest first", rfqListSchema),
    ...readRefusals,
  },
});

const createRfqRoute = createRoute({
  method: "post",
  operationId: "createRfq",
  path: "/{workspaceId}/rfqs",
  tags: TAGS,
  summary: "Create a request for quote",
  description:
    "Makes a draft, with lines and suppliers when given. Nobody outside sees it until it is sent.",
  middleware: needs(CREATE),
  request: { params: workspaceParam, body: json(createRfqBody) },
  responses: {
    201: jsonResponse("The draft", rfqSchema),
    ...readRefusals,
    ...writeRefusals,
  },
});

const getRfqRoute = createRoute({
  method: "get",
  operationId: "getRfq",
  path: "/{workspaceId}/rfqs/{rfqId}",
  tags: TAGS,
  summary: "Get a request for quote",
  description:
    "The request with its lines, the suppliers asked and where each answer stands. Needs rfq:read.",
  middleware: needs({ rfq: ["read"] }),
  request: { params: rfqParam },
  responses: { 200: jsonResponse("The request", rfqSchema), ...rfqRefusals },
});

const updateRfqRoute = createRoute({
  method: "patch",
  operationId: "updateRfq",
  path: "/{workspaceId}/rfqs/{rfqId}",
  tags: TAGS,
  summary: "Update a request for quote",
  description:
    "Title, dates and notes. Suppliers who have the link see the new text at once.",
  middleware: needs(UPDATE),
  request: { params: rfqParam, body: json(updateRfqBody) },
  responses: {
    200: jsonResponse("The request", rfqSchema),
    ...rfqRefusals,
    ...writeRefusals,
  },
});

const deleteRfqRoute = createRoute({
  method: "delete",
  operationId: "deleteRfq",
  path: "/{workspaceId}/rfqs/{rfqId}",
  tags: TAGS,
  summary: "Delete a request for quote",
  description: "Only a draft or a cancelled one, with its quotes and links.",
  middleware: needs(DELETE),
  request: { params: rfqParam },
  responses: {
    200: jsonResponse("Deleted", deletedSchema),
    ...rfqRefusals,
    409: errorResponse("Sent, closed, or a quote became an order"),
  },
});

const addRfqLineRoute = createRoute({
  method: "post",
  operationId: "addRfqLine",
  path: "/{workspaceId}/rfqs/{rfqId}/lines",
  tags: TAGS,
  summary: "Add a line to a draft request",
  description:
    "Only while the request is a draft: sending it locks the lines. Needs rfq:update.",
  middleware: needs(UPDATE),
  request: { params: rfqParam, body: json(rfqLineBody) },
  responses: {
    200: jsonResponse("The request", rfqSchema),
    ...rfqRefusals,
    ...writeRefusals,
  },
});

const updateRfqLineRoute = createRoute({
  method: "put",
  operationId: "updateRfqLine",
  path: "/{workspaceId}/rfqs/{rfqId}/lines/{lineId}",
  tags: TAGS,
  summary: "Replace a line of a draft request",
  description:
    "The whole line as it should be, and only while the request is a draft. Needs rfq:update.",
  middleware: needs(UPDATE),
  request: { params: rfqLineParam, body: json(rfqLineBody) },
  responses: {
    200: jsonResponse("The request", rfqSchema),
    ...rfqRefusals,
    ...writeRefusals,
  },
});

const deleteRfqLineRoute = createRoute({
  method: "delete",
  operationId: "deleteRfqLine",
  path: "/{workspaceId}/rfqs/{rfqId}/lines/{lineId}",
  tags: TAGS,
  summary: "Remove a line from a draft request",
  description: "Only while the request is a draft. Needs rfq:update.",
  middleware: needs(UPDATE),
  request: { params: rfqLineParam },
  responses: {
    200: jsonResponse("The request", rfqSchema),
    ...rfqRefusals,
    409: writeRefusals[409],
  },
});

const addSupplierRoute = createRoute({
  method: "post",
  operationId: "addRfqSupplier",
  path: "/{workspaceId}/rfqs/{rfqId}/suppliers",
  tags: TAGS,
  summary: "Add a supplier to a request",
  description:
    "On a sent request the supplier's quote waits as a draft until it is sent too.",
  middleware: needs(UPDATE),
  request: { params: rfqParam, body: json(addSupplierBody) },
  responses: {
    200: jsonResponse("The request", rfqSchema),
    ...rfqRefusals,
    ...writeRefusals,
  },
});

const removeSupplierRoute = createRoute({
  method: "delete",
  operationId: "removeRfqSupplier",
  path: "/{workspaceId}/rfqs/{rfqId}/suppliers/{supplierId}",
  tags: TAGS,
  summary: "Remove a supplier nobody has asked yet",
  description:
    "A supplier who was asked already stays; cancel their quote instead. Needs rfq:update.",
  middleware: needs(UPDATE),
  request: { params: rfqSupplierParam },
  responses: {
    200: jsonResponse("The request", rfqSchema),
    ...rfqRefusals,
    409: errorResponse("The supplier was asked already"),
  },
});

const sendRfqRoute = createRoute({
  method: "post",
  operationId: "sendRfq",
  path: "/{workspaceId}/rfqs/{rfqId}/send",
  tags: TAGS,
  summary: "Send a request to its suppliers",
  description:
    "Locks the lines and gives every supplier a private link, shown once in the answer and emailed when asked. The links are null when you may not see prices; the emails still go out.",
  middleware: needs(SEND),
  request: { params: rfqParam, body: json(sendBody) },
  responses: {
    200: jsonResponse("The links, each shown once", sentQuotesSchema),
    ...rfqRefusals,
    409: writeRefusals[409],
    422: errorResponse("No lines, no suppliers, or a supplier not in use"),
  },
});

const rfqActionRoute = createRoute({
  method: "post",
  operationId: "changeRfqStatus",
  path: "/{workspaceId}/rfqs/{rfqId}/action",
  tags: TAGS,
  summary: "Close, reopen or cancel a request",
  description:
    "Closed, suppliers can't change their answers. Cancelled, their links stop working. Reopening needs rfq:send.",
  middleware: needs(UPDATE),
  request: { params: rfqParam, body: json(rfqActionBody) },
  responses: {
    200: jsonResponse("The request", rfqSchema),
    ...rfqRefusals,
    409: writeRefusals[409],
  },
});

const duplicateRfqRoute = createRoute({
  method: "post",
  operationId: "duplicateRfq",
  path: "/{workspaceId}/rfqs/{rfqId}/duplicate",
  tags: TAGS,
  summary: "Copy a request into a new draft",
  description:
    "Takes over the title, notes, lines and suppliers, without the dates, links or answers. Suppliers no longer in use are left out. Needs rfq:create.",
  middleware: needs(CREATE),
  request: { params: rfqParam },
  responses: {
    201: jsonResponse("The new draft", rfqSchema),
    ...rfqRefusals,
  },
});

const compareRoute = createRoute({
  method: "get",
  operationId: "compareRfqQuotes",
  path: "/{workspaceId}/rfqs/{rfqId}/compare",
  tags: TAGS,
  summary: "Compare the quotes of a request",
  description:
    "Every answered price side by side, with its amount in the company's currency and the lowest of each quantity marked. Prices are null for callers who may not see them.",
  middleware: needs({ rfq: ["read"] }),
  request: { params: rfqParam },
  responses: {
    200: jsonResponse("The comparison", comparisonSchema),
    ...rfqRefusals,
  },
});

const winnersRoute = createRoute({
  method: "put",
  operationId: "chooseRfqWinners",
  path: "/{workspaceId}/rfqs/{rfqId}/winners",
  tags: TAGS,
  summary: "Choose the winning prices",
  description:
    "One price per line, or null to take the choice back. Lines not named keep their choice.",
  middleware: needs(UPDATE),
  request: { params: rfqParam, body: json(winnersBody) },
  responses: {
    200: jsonResponse("The comparison", comparisonSchema),
    ...rfqRefusals,
    400: writeRefusals[400],
    409: errorResponse("The request is not open, or the price is gone"),
  },
});

const orderRfqRoute = createRoute({
  method: "post",
  operationId: "orderRfq",
  path: "/{workspaceId}/rfqs/{rfqId}/orders",
  tags: TAGS,
  summary: "Order the chosen prices",
  description:
    "Makes one draft purchase order per chosen supplier and closes the request, so a second call makes nothing.",
  middleware: needs(ORDER),
  request: { params: rfqParam, body: json(orderRfqBody) },
  responses: {
    200: jsonResponse("The new orders", createdOrdersSchema),
    ...rfqRefusals,
    ...preflightResponses,
  },
});

// ---- quotes ----

const listQuotesRoute = createRoute({
  method: "get",
  operationId: "listSupplierQuotes",
  path: "/{workspaceId}/quotes",
  tags: TAGS,
  summary: "List supplier quotes",
  description:
    "Quotes asked for in a request and quotes typed in by hand, newest first. Needs rfq:read.",
  middleware: needs({ rfq: ["read"] }),
  request: { params: workspaceParam, query: listQuotesQuery },
  responses: {
    200: jsonResponse("One page, newest first", quoteListSchema),
    ...readRefusals,
  },
});

const createQuoteRoute = createRoute({
  method: "post",
  operationId: "createSupplierQuote",
  path: "/{workspaceId}/quotes",
  tags: TAGS,
  summary: "Create a supplier quote",
  description:
    "A quote typed in by hand, or lines to send to one supplier, without a request for quote.",
  middleware: needs(CREATE),
  request: { params: workspaceParam, body: json(createQuoteBody) },
  responses: {
    201: jsonResponse("The draft", quoteSchema),
    ...readRefusals,
    ...writeRefusals,
  },
});

const getQuoteRoute = createRoute({
  method: "get",
  operationId: "getSupplierQuote",
  path: "/{workspaceId}/quotes/{quoteId}",
  tags: TAGS,
  summary: "Get a supplier quote",
  description:
    "The quote with its lines and prices. Prices are null for callers who may not see them. Needs rfq:read.",
  middleware: needs({ rfq: ["read"] }),
  request: { params: quoteParam },
  responses: { 200: jsonResponse("The quote", quoteSchema), ...quoteRefusals },
});

const updateQuoteRoute = createRoute({
  method: "patch",
  operationId: "updateSupplierQuote",
  path: "/{workspaceId}/quotes/{quoteId}",
  tags: TAGS,
  summary: "Update a supplier quote",
  description:
    "Internal notes and the exchange rate stay editable until it is ordered; everything else until it is accepted.",
  middleware: needs(UPDATE),
  request: { params: quoteParam, body: json(updateQuoteBody) },
  responses: {
    200: jsonResponse("The quote", quoteSchema),
    ...quoteRefusals,
    ...writeRefusals,
  },
});

const deleteQuoteRoute = createRoute({
  method: "delete",
  operationId: "deleteSupplierQuote",
  path: "/{workspaceId}/quotes/{quoteId}",
  tags: TAGS,
  summary: "Delete a supplier quote",
  description:
    "Only a draft or a cancelled one, with its links. A quote that became an order stays. Needs rfq:delete.",
  middleware: needs(DELETE),
  request: { params: quoteParam },
  responses: {
    200: jsonResponse("Deleted", deletedSchema),
    ...quoteRefusals,
    409: errorResponse("Only a draft or a cancelled quote can be deleted"),
  },
});

const addQuoteLineRoute = createRoute({
  method: "post",
  operationId: "addSupplierQuoteLine",
  path: "/{workspaceId}/quotes/{quoteId}/lines",
  tags: TAGS,
  summary: "Add a line to a quote",
  description: "Not for a request's quote: its lines come from the request.",
  middleware: needs(UPDATE),
  request: { params: quoteParam, body: json(quoteLineBody) },
  responses: {
    200: jsonResponse("The quote", quoteSchema),
    ...quoteRefusals,
    ...writeRefusals,
  },
});

const updateQuoteLineRoute = createRoute({
  method: "put",
  operationId: "updateSupplierQuoteLine",
  path: "/{workspaceId}/quotes/{quoteId}/lines/{lineId}",
  tags: TAGS,
  summary: "Replace a line of a quote",
  description:
    "On a request's quote only the answer changes: prices, part number, note and whether it is offered.",
  middleware: needs(UPDATE),
  request: { params: quoteLineParam, body: json(quoteLineBody) },
  responses: {
    200: jsonResponse("The quote", quoteSchema),
    ...quoteRefusals,
    ...writeRefusals,
  },
});

const deleteQuoteLineRoute = createRoute({
  method: "delete",
  operationId: "deleteSupplierQuoteLine",
  path: "/{workspaceId}/quotes/{quoteId}/lines/{lineId}",
  tags: TAGS,
  summary: "Remove a line from a quote",
  description:
    "Not for a request's quote: mark the line as not offered instead. Needs rfq:update.",
  middleware: needs(UPDATE),
  request: { params: quoteLineParam },
  responses: {
    200: jsonResponse("The quote", quoteSchema),
    ...quoteRefusals,
    409: writeRefusals[409],
  },
});

const sendQuoteRoute = createRoute({
  method: "post",
  operationId: "sendSupplierQuote",
  path: "/{workspaceId}/quotes/{quoteId}/send",
  tags: TAGS,
  summary: "Ask a supplier for a quote",
  description:
    "Makes a new private link, shown once in the answer, or null when you may not see prices. Links made before keep working.",
  middleware: needs(SEND),
  request: { params: quoteParam, body: json(sendBody) },
  responses: {
    200: jsonResponse("The link, shown once", sentQuotesSchema),
    ...quoteRefusals,
    409: writeRefusals[409],
    422: errorResponse("No lines, or a supplier not in use"),
  },
});

const quoteActionRoute = createRoute({
  method: "post",
  operationId: "changeSupplierQuoteStatus",
  path: "/{workspaceId}/quotes/{quoteId}/action",
  tags: TAGS,
  summary: "Accept, decline, reopen or cancel a quote",
  description:
    "Accepting settles the numbers until the quote is reopened, and needs at least one price. Needs rfq:update.",
  middleware: needs(UPDATE),
  request: { params: quoteParam, body: json(quoteActionBody) },
  responses: {
    200: jsonResponse("The quote", quoteSchema),
    ...quoteRefusals,
    409: writeRefusals[409],
    422: errorResponse("A quote without a price can't be accepted"),
  },
});

const orderQuoteRoute = createRoute({
  method: "post",
  operationId: "orderSupplierQuote",
  path: "/{workspaceId}/quotes/{quoteId}/orders",
  tags: TAGS,
  summary: "Order from one quote",
  description:
    "Makes a draft purchase order from the prices named. On a request's quote it also closes the request.",
  middleware: needs(ORDER),
  request: { params: quoteParam, body: json(orderQuoteBody) },
  responses: {
    200: jsonResponse("The new order", createdOrdersSchema),
    400: writeRefusals[400],
    ...quoteRefusals,
    ...preflightResponses,
  },
});

const savePricesRoute = createRoute({
  method: "post",
  operationId: "saveSupplierQuotePrices",
  path: "/{workspaceId}/quotes/{quoteId}/prices",
  tags: TAGS,
  summary: "Save a quote's prices to the supplier's items",
  description:
    "Every quoted quantity becomes a price break of the supplier's item. Needs supplier:update as well.",
  middleware: needs({ rfq: ["update"], supplier: ["update"] }),
  request: { params: quoteParam },
  responses: {
    200: jsonResponse("How many prices were saved", savedPricesSchema),
    ...quoteRefusals,
    409: errorResponse("The quote was not answered yet"),
  },
});

const previewPricesRoute = createRoute({
  method: "get",
  operationId: "previewSupplierQuotePrices",
  path: "/{workspaceId}/quotes/{quoteId}/prices",
  tags: TAGS,
  summary: "Preview a quote's prices against the supplier's items",
  description:
    "What saving the quote's prices would change: each price break and lead time, old and new. Writes nothing. Needs supplier:update as well.",
  middleware: needs({ rfq: ["update"], supplier: ["update"] }),
  request: { params: quoteParam },
  responses: {
    200: jsonResponse("The changes", supplierPriceChangesSchema),
    ...quoteRefusals,
  },
});

const rfq = apiRouter<Variables>()
  .openapi(listRfqsRoute, async (c) =>
    c.json(await listRfqs(c.get("workspaceId"), c.req.valid("query")), 200),
  )
  .openapi(createRfqRoute, async (c) => {
    const body = c.req.valid("json");
    const created = await runWrite("Creating a request", (context) =>
      createRfq(context, { ...actorOf(c), ...body }),
    );
    return c.json(await rfqAnswer(c, created.id), 201);
  })
  .openapi(getRfqRoute, async (c) =>
    c.json(await rfqAnswer(c, c.req.valid("param").rfqId), 200),
  )
  .openapi(updateRfqRoute, async (c) => {
    const { rfqId } = c.req.valid("param");
    const patch = c.req.valid("json");
    await runWrite("Updating a request", (context) =>
      updateRfq(context, { ...actorOf(c), rfqId, patch }),
    );
    return c.json(await rfqAnswer(c, rfqId), 200);
  })
  .openapi(deleteRfqRoute, async (c) => {
    const { rfqId } = c.req.valid("param");
    await runWrite("Deleting a request", (context) =>
      deleteRfq(context, { ...actorOf(c), rfqId }),
    );
    return c.json({ deleted: true as const }, 200);
  })
  .openapi(addRfqLineRoute, async (c) => {
    const { rfqId } = c.req.valid("param");
    const line = c.req.valid("json");
    await runWrite("Adding a line", (context) =>
      addRfqLine(context, { ...actorOf(c), rfqId, line }),
    );
    return c.json(await rfqAnswer(c, rfqId), 200);
  })
  .openapi(updateRfqLineRoute, async (c) => {
    const { rfqId, lineId } = c.req.valid("param");
    const line = c.req.valid("json");
    await runWrite("Changing a line", (context) =>
      updateRfqLine(context, { ...actorOf(c), rfqId, lineId, line }),
    );
    return c.json(await rfqAnswer(c, rfqId), 200);
  })
  .openapi(deleteRfqLineRoute, async (c) => {
    const { rfqId, lineId } = c.req.valid("param");
    await runWrite("Removing a line", (context) =>
      deleteRfqLine(context, { ...actorOf(c), rfqId, lineId }),
    );
    return c.json(await rfqAnswer(c, rfqId), 200);
  })
  .openapi(addSupplierRoute, async (c) => {
    const { rfqId } = c.req.valid("param");
    const body = c.req.valid("json");
    await runWrite("Adding a supplier", (context) =>
      addRfqSupplier(context, { ...actorOf(c), rfqId, ...body }),
    );
    return c.json(await rfqAnswer(c, rfqId), 200);
  })
  .openapi(removeSupplierRoute, async (c) => {
    const { rfqId, supplierId } = c.req.valid("param");
    await runWrite("Removing a supplier", (context) =>
      removeRfqSupplier(context, { ...actorOf(c), rfqId, supplierId }),
    );
    return c.json(await rfqAnswer(c, rfqId), 200);
  })
  .openapi(sendRfqRoute, async (c) => {
    const { rfqId } = c.req.valid("param");
    const sent = await sendRfq({
      ...actorOf(c),
      rfqId,
      email: c.req.valid("json").email,
    });
    c.header("Cache-Control", "no-store");
    return c.json(await sentAnswer(c, sent), 200);
  })
  .openapi(rfqActionRoute, async (c) => {
    const { rfqId } = c.req.valid("param");
    const { action } = c.req.valid("json");
    if (action === "reopen" && !(await hasWorkspacePermission(c, SEND))) {
      throw new HTTPException(403, { message: "Insufficient permissions" });
    }
    await runWrite("Changing a request", (context) =>
      changeRfqStatus(context, { ...actorOf(c), rfqId, action }),
    );
    return c.json(await rfqAnswer(c, rfqId), 200);
  })
  .openapi(duplicateRfqRoute, async (c) => {
    const { rfqId } = c.req.valid("param");
    const created = await runWrite("Copying a request", (context) =>
      duplicateRfq(context, { ...actorOf(c), rfqId }),
    );
    return c.json(await rfqAnswer(c, created.id), 201);
  })
  .openapi(compareRoute, async (c) =>
    c.json(
      await compareRfq(
        c.get("workspaceId"),
        c.req.valid("param").rfqId,
        await viewerOf(c),
      ),
      200,
    ),
  )
  .openapi(winnersRoute, async (c) => {
    const { rfqId } = c.req.valid("param");
    const { picks } = c.req.valid("json");
    await assertPrices(c);
    await runWrite("Choosing prices", (context) =>
      chooseWinners(context, { ...actorOf(c), rfqId, picks }),
    );
    return c.json(
      await compareRfq(c.get("workspaceId"), rfqId, await viewerOf(c)),
      200,
    );
  })
  .openapi(orderRfqRoute, async (c) => {
    const { rfqId } = c.req.valid("param");
    const body = c.req.valid("json");
    await assertPrices(c);
    if (body.savePrices) await assertSavesPrices(c);
    const { orders } = await orderRfq({ ...actorOf(c), rfqId, ...body });
    return c.json({ orders }, 200);
  })
  .openapi(listQuotesRoute, async (c) =>
    c.json(await listQuotes(c.get("workspaceId"), c.req.valid("query")), 200),
  )
  .openapi(createQuoteRoute, async (c) => {
    const body = c.req.valid("json");
    if (
      body.shippingCost !== undefined ||
      body.exchangeRate !== undefined ||
      body.lines?.length
    ) {
      await assertPrices(c);
    }
    const created = await runWrite("Creating a quote", (context) =>
      createQuote(context, { ...actorOf(c), ...body }),
    );
    return c.json(await quoteAnswer(c, created.id), 201);
  })
  .openapi(getQuoteRoute, async (c) =>
    c.json(await quoteAnswer(c, c.req.valid("param").quoteId), 200),
  )
  .openapi(updateQuoteRoute, async (c) => {
    const { quoteId } = c.req.valid("param");
    const patch = c.req.valid("json");
    if (
      patch.shippingCost !== undefined ||
      patch.exchangeRate !== undefined ||
      patch.currency !== undefined
    ) {
      await assertPrices(c);
    }
    await runWrite("Updating a quote", (context) =>
      updateQuote(context, { ...actorOf(c), quoteId, patch }),
    );
    return c.json(await quoteAnswer(c, quoteId), 200);
  })
  .openapi(deleteQuoteRoute, async (c) => {
    const { quoteId } = c.req.valid("param");
    await runWrite("Deleting a quote", (context) =>
      deleteQuote(context, { ...actorOf(c), quoteId }),
    );
    return c.json({ deleted: true as const }, 200);
  })
  .openapi(addQuoteLineRoute, async (c) => {
    const { quoteId } = c.req.valid("param");
    const line = c.req.valid("json");
    await assertPrices(c);
    await runWrite("Adding a line", (context) =>
      addQuoteLine(context, { ...actorOf(c), quoteId, line }),
    );
    return c.json(await quoteAnswer(c, quoteId), 200);
  })
  .openapi(updateQuoteLineRoute, async (c) => {
    const { quoteId, lineId } = c.req.valid("param");
    const line = c.req.valid("json");
    await assertPrices(c);
    await runWrite("Changing a line", (context) =>
      updateQuoteLine(context, { ...actorOf(c), quoteId, lineId, line }),
    );
    return c.json(await quoteAnswer(c, quoteId), 200);
  })
  .openapi(deleteQuoteLineRoute, async (c) => {
    const { quoteId, lineId } = c.req.valid("param");
    await runWrite("Removing a line", (context) =>
      deleteQuoteLine(context, { ...actorOf(c), quoteId, lineId }),
    );
    return c.json(await quoteAnswer(c, quoteId), 200);
  })
  .openapi(sendQuoteRoute, async (c) => {
    const { quoteId } = c.req.valid("param");
    const sent = await sendQuote({
      ...actorOf(c),
      quoteId,
      email: c.req.valid("json").email,
    });
    c.header("Cache-Control", "no-store");
    return c.json(await sentAnswer(c, [sent]), 200);
  })
  .openapi(quoteActionRoute, async (c) => {
    const { quoteId } = c.req.valid("param");
    const body = c.req.valid("json");
    await runWrite("Changing a quote", (context) =>
      changeQuoteStatus(context, { ...actorOf(c), quoteId, ...body }),
    );
    return c.json(await quoteAnswer(c, quoteId), 200);
  })
  .openapi(orderQuoteRoute, async (c) => {
    const { quoteId } = c.req.valid("param");
    const body = c.req.valid("json");
    await assertPrices(c);
    if (body.savePrices) await assertSavesPrices(c);
    const { orders } = await orderQuote({ ...actorOf(c), quoteId, ...body });
    return c.json({ orders }, 200);
  })
  .openapi(previewPricesRoute, async (c) => {
    const { quoteId } = c.req.valid("param");
    await assertPrices(c);
    const workspaceId = c.get("workspaceId");
    const quote = await loadQuote(db, workspaceId, quoteId);
    const lines = await loadQuoteLines(db, [quote.id]);
    const changes = await previewSupplierPrices(
      db,
      quotePriceInputs(quote, lines),
    );
    return c.json({ changes }, 200);
  })
  .openapi(savePricesRoute, async (c) => {
    const { quoteId } = c.req.valid("param");
    await assertPrices(c);
    const actor = actorOf(c);
    const saved = await runWrite("Saving prices", async (context) => {
      const { quote } = await lockQuote(context.tx, actor.workspaceId, quoteId);
      if (
        quote.status !== "submitted" &&
        quote.status !== "active" &&
        quote.status !== "ordered"
      ) {
        throw new HTTPException(409, {
          message: "Wait for the answer, or accept the quote, first",
        });
      }
      return saveQuotePrices(
        context,
        quote,
        actor.userId,
        await loadQuoteLines(context.tx, [quote.id]),
      );
    });
    return c.json({ saved }, 200);
  });

export default rfq;

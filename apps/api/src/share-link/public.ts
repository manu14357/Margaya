import type { MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  apiRouter,
  createRoute,
  errorResponse,
  jsonResponse,
  z,
} from "../openapi";
import { perIpLimit, publicResponseHeaders } from "../public-board/gate";
import { PUBLIC_LIMITS } from "../public-board/limits";
import {
  acknowledgeOrder,
  supplierOrderView,
} from "../purchase-order/acknowledge";
import {
  declinePublicQuote,
  publicQuote,
  submitPublicQuote,
} from "../rfq/public-quote";
import { runWrite } from "../rfq/run";
import supplierPortalPublic from "../supplier-portal/public";
import publicScar from "../supplier-quality/public";
import { boundedRequestBody } from "../utils/bounded-request-body";
import { createRateLimiter, enforceRateLimits } from "../utils/rate-limit";
import { publicCompany } from "./company";
import {
  confirmBody,
  declineBody,
  orderAnswer,
  publicOrderSchema,
  publicQuoteSchema,
  submitBody,
} from "./public-shapes";
import {
  lockShareLink,
  markShareLinkAnswered,
  recordShareLinkOpened,
  resolveShareLink,
  type ShareLinkRow,
  shareLinkUnavailable,
} from "./service";

// The pages a supplier opens from a link (quote, order confirmation).
// Mounted under /public-supplier before the app-wide auth middleware: the
// link's token authenticates, nobody signs in.
//
// The token comes in the X-Share-Token header, never in the URL, so request
// logs, error reports and proxies don't record it. Guessing is bounded by
// the per-IP limits, which count before the token is looked at; one link has
// limits of its own, so a shared link can't flood the buyer.

const TAGS = ["Public supplier pages"];
const LINK_404 =
  "The link is unknown, over, turned off, or its record is no longer open";
const TOO_MANY = "Too many requests; see Retry-After";
/** The longest answer: every line priced five times, with notes. */
const MAX_BODY_BYTES = 512 * 1024;

const LINK_READS = createRateLimiter({
  name: "supplier-link-read",
  windowSeconds: 60,
  max: 120,
});
const LINK_WRITES = createRateLimiter({
  name: "supplier-link-write",
  windowSeconds: 60,
  max: 10,
});
const LINK_WRITES_DAY = createRateLimiter({
  name: "supplier-link-write-day",
  windowSeconds: 24 * 60 * 60,
  max: 100,
});

const read: MiddlewareHandler[] = [perIpLimit(PUBLIC_LIMITS.read)];
const write: MiddlewareHandler[] = [
  perIpLimit(PUBLIC_LIMITS.write),
  boundedRequestBody(MAX_BODY_BYTES),
];

// Optional here, so a request without it gets the same 404 as a wrong one.
const tokenHeader = z.object({
  "x-share-token": z.string().optional().openapi({
    description: "The token at the end of the page's address",
  }),
});

const json = <T extends z.ZodType>(schema: T) => ({
  required: true,
  content: { "application/json": { schema } },
});
const refusals = {
  404: errorResponse(LINK_404),
  429: errorResponse(TOO_MANY),
};
const writeRefusals = {
  ...refusals,
  400: errorResponse("An invalid field"),
  409: errorResponse("Closed, or changed since the page was opened"),
  413: errorResponse("The answer is too large"),
};

const getQuoteRoute = createRoute({
  method: "get",
  operationId: "getPublicSupplierQuote",
  path: "/quote",
  tags: TAGS,
  summary: "Get a quote request by link",
  description:
    "What one supplier was asked to price, and their answer so far. Nothing about other suppliers.",
  security: [],
  middleware: read,
  request: { headers: tokenHeader },
  responses: {
    200: jsonResponse("The request", publicQuoteSchema),
    ...refusals,
  },
});

const submitQuoteRoute = createRoute({
  method: "post",
  operationId: "submitPublicSupplierQuote",
  path: "/quote",
  tags: TAGS,
  summary: "Answer a quote request by link",
  description:
    "Sends the prices of every line. Sending again replaces the answer, until the buyer settles the quote or closes the request (409).",
  security: [],
  middleware: write,
  request: { headers: tokenHeader, body: json(submitBody) },
  responses: {
    200: jsonResponse("The saved answer", publicQuoteSchema),
    ...writeRefusals,
    422: errorResponse("No line has a price"),
  },
});

const declineQuoteRoute = createRoute({
  method: "post",
  operationId: "declinePublicSupplierQuote",
  path: "/quote/decline",
  tags: TAGS,
  summary: "Decline a quote request by link",
  description:
    "The supplier says they won't quote, with a reason if they like. Declining twice changes nothing.",
  security: [],
  middleware: write,
  request: { headers: tokenHeader, body: json(declineBody) },
  responses: {
    200: jsonResponse("The declined request", publicQuoteSchema),
    ...writeRefusals,
  },
});

const getOrderRoute = createRoute({
  method: "get",
  operationId: "getPublicPurchaseOrder",
  path: "/order",
  tags: TAGS,
  summary: "Get a purchase order by link",
  description:
    "The order as it was last sent to the supplier, with the dates promised since.",
  security: [],
  middleware: read,
  request: { headers: tokenHeader },
  responses: {
    200: jsonResponse("The order", publicOrderSchema),
    ...refusals,
  },
});

const confirmOrderRoute = createRoute({
  method: "post",
  operationId: "confirmPublicPurchaseOrder",
  path: "/order/confirm",
  tags: TAGS,
  summary: "Confirm a purchase order by link",
  description:
    "Says the order was received and when it arrives. Confirming again replaces the dates. Names the revision it confirms, and is refused (409) when the buyer released a newer one.",
  security: [],
  middleware: write,
  request: { headers: tokenHeader, body: json(confirmBody) },
  responses: {
    200: jsonResponse("The confirmed order", publicOrderSchema),
    ...writeRefusals,
  },
});

async function openLink(
  token: string | undefined,
  kind: ShareLinkRow["kind"],
  use: "read" | "write",
): Promise<ShareLinkRow> {
  const link = await resolveShareLink(token, kind);
  await enforceRateLimits(
    use === "read"
      ? [[LINK_READS, link.id]]
      : [
          [LINK_WRITES, link.id],
          [LINK_WRITES_DAY, link.id],
        ],
  );
  return link;
}

/** A record that is gone or cancelled reads like a link that never was. */
function neutral(error: unknown): never {
  throw error instanceof HTTPException && error.status === 404
    ? shareLinkUnavailable()
    : error;
}

async function publicOrder(link: ShareLinkRow) {
  const [view, company] = await Promise.all([
    supplierOrderView(db, {
      workspaceId: link.workspaceId,
      orderId: link.recordId,
    }).catch(neutral),
    publicCompany(db, link.workspaceId),
  ]);
  if (!view) throw shareLinkUnavailable();
  return orderAnswer(view, company);
}

const router = apiRouter();
router.use("*", publicResponseHeaders());

const publicSupplier = router
  .openapi(getQuoteRoute, async (c) => {
    const link = await openLink(
      c.req.valid("header")["x-share-token"],
      "supplier_quote",
      "read",
    );
    const quote = await publicQuote(link);
    await recordShareLinkOpened(link.id);
    return c.json(quote, 200);
  })
  .openapi(submitQuoteRoute, async (c) => {
    const link = await openLink(
      c.req.valid("header")["x-share-token"],
      "supplier_quote",
      "write",
    );
    await submitPublicQuote(link, c.req.valid("json"));
    return c.json(await publicQuote(link), 200);
  })
  .openapi(declineQuoteRoute, async (c) => {
    const link = await openLink(
      c.req.valid("header")["x-share-token"],
      "supplier_quote",
      "write",
    );
    await declinePublicQuote(link, c.req.valid("json"));
    return c.json(await publicQuote(link), 200);
  })
  .openapi(getOrderRoute, async (c) => {
    const link = await openLink(
      c.req.valid("header")["x-share-token"],
      "po_ack",
      "read",
    );
    const order = await publicOrder(link);
    await recordShareLinkOpened(link.id);
    return c.json(order, 200);
  })
  .openapi(confirmOrderRoute, async (c) => {
    const link = await openLink(
      c.req.valid("header")["x-share-token"],
      "po_ack",
      "write",
    );
    const body = c.req.valid("json");
    // A cancelled or withdrawn order is a 404 here too, not "can't confirm".
    await publicOrder(link);
    await runWrite("Confirming an order", async (context) => {
      await acknowledgeOrder(context, {
        workspaceId: link.workspaceId,
        orderId: link.recordId,
        name: body.name,
        note: body.note,
        revision: body.revision,
        promisedDate: body.promisedDate,
        lines: body.lines,
        userId: null,
      }).catch(neutral);
      await lockShareLink(context, link.id);
      await markShareLinkAnswered(context, link.id);
    });
    return c.json(await publicOrder(link), 200);
  })
  // Supplier portal accounts: a session header instead of a link token.
  .route("/portal", supplierPortalPublic)
  // Corrective action requests (Quality): a link of kind "scar".
  .route("/scar", publicScar);

export default publicSupplier;

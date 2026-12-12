import type { MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  apiRouter,
  createRoute,
  errorResponse,
  jsonResponse,
  nullableResponseTimestamp,
  z,
} from "../openapi";
import { perIpLimit, publicResponseHeaders } from "../public-board/gate";
import { PUBLIC_LIMITS } from "../public-board/limits";
import {
  acknowledgeOrder,
  type SupplierOrderView,
  supplierOrderView,
} from "../purchase-order/acknowledge";
import { currencyDigits } from "../purchase-order/money";
import {
  declinePublicQuote,
  publicQuote,
  submitPublicQuote,
} from "../rfq/public-quote";
import { runWrite } from "../rfq/run";
import { calendarDate, priceFields, zeroOrMore } from "../rfq/schema";
import { MAX_LINES, MAX_QUANTITIES, MAX_TEXT } from "../rfq/types";
import { boundedRequestBody } from "../utils/bounded-request-body";
import { createRateLimiter, enforceRateLimits } from "../utils/rate-limit";
import { publicCompany } from "./company";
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

const name = z
  .string()
  .trim()
  .transform((value) => value.replace(/\s+/g, " "))
  .pipe(z.string().min(1).max(MAX_TEXT))
  .openapi({ type: "string", description: "Who answers, as they type it" });
const shortText = z.string().trim().max(MAX_TEXT).nullish();
const note = z.string().trim().max(2_000).nullish();

const submitBody = z
  .strictObject({
    name,
    currency: z.string().length(3).openapi({
      description:
        "The currency the page showed; 409 when the prices are asked in another one now",
    }),
    reference: shortText.openapi({ description: "Your own quote number" }),
    validUntil: calendarDate.nullish(),
    shippingCost: zeroOrMore.nullish(),
    note,
    lines: z
      .array(
        z.strictObject({
          lineId: z.string().min(1).max(64),
          noBid: z.boolean(),
          supplierPartNumber: shortText,
          note: z.string().trim().max(1_000).nullish(),
          prices: z
            .array(z.strictObject(priceFields))
            .min(1)
            .max(MAX_QUANTITIES),
        }),
      )
      .min(1)
      .max(MAX_LINES),
  })
  .openapi("SubmitPublicQuote");

const declineBody = z
  .strictObject({ name, reason: note })
  .openapi("DeclinePublicQuote");

const confirmBody = z
  .strictObject({
    name,
    note,
    revision: z.number().int().min(0).openapi({
      description:
        "The revision the page showed; 409 when there is a newer one",
    }),
    promisedDate: calendarDate.nullish().openapi({
      description: "When the whole order arrives",
    }),
    lines: z
      .array(
        z.strictObject({
          lineId: z.string().min(1).max(64),
          promisedDate: calendarDate.nullable(),
        }),
      )
      .max(500)
      .optional()
      .openapi({ description: "Lines that arrive on another day" }),
  })
  .openapi("ConfirmPublicOrder");

const companySchema = z.object({
  name: z.string(),
  address: z.array(z.string()),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  website: z.string().nullable(),
});
const day = z.string().nullable();

const publicQuoteSchema = z
  .object({
    company: companySchema,
    supplierName: z.string(),
    buyerName: z.string().nullable(),
    number: z.string(),
    title: z.string().nullable(),
    note: z.string().nullable(),
    dueDate: day,
    requiredDate: day,
    currency: z.string(),
    currencyDigits: z.number().int(),
    status: z.enum(["open", "submitted", "declined", "closed"]),
    canAnswer: z.boolean(),
    answer: z.object({
      submittedAt: nullableResponseTimestamp,
      name: z.string().nullable(),
      reference: z.string().nullable(),
      validUntil: day,
      shippingCost: z.string(),
      note: z.string().nullable(),
    }),
    lines: z.array(
      z.object({
        id: z.string(),
        itemNumber: z.string().nullable(),
        description: z.string(),
        unitCode: z.string().nullable(),
        note: z.string().nullable(),
        supplierPartNumber: z.string().nullable(),
        noBid: z.boolean(),
        supplierNote: z.string().nullable(),
        prices: z.array(
          z.object({
            quantity: z.string(),
            unitPrice: z.string().nullable(),
            setupPrice: z.string(),
            leadTimeDays: z.number().int().nullable(),
          }),
        ),
      }),
    ),
  })
  .openapi("PublicSupplierQuote");

const publicOrderSchema = z
  .object({
    company: companySchema,
    number: z.string(),
    revision: z.number().int(),
    currency: z.string(),
    currencyDigits: z.number().int(),
    orderDate: day,
    requiredDate: day,
    promisedDate: day,
    supplierReference: z.string().nullable(),
    paymentTerms: z.string().nullable(),
    supplierNotes: z.string().nullable(),
    supplierName: z.string(),
    contactName: z.string().nullable(),
    buyerName: z.string().nullable(),
    shipTo: z.string().nullable(),
    shippingCost: z.string(),
    taxAmount: z.string(),
    subtotal: z.string(),
    total: z.string(),
    confirmedAt: nullableResponseTimestamp,
    confirmedBy: z.string().nullable(),
    confirmationNote: z.string().nullable(),
    canConfirm: z.boolean(),
    lines: z.array(
      z.object({
        id: z.string(),
        itemNumber: z.string().nullable(),
        description: z.string(),
        supplierPartNumber: z.string().nullable(),
        quantity: z.string(),
        unitCode: z.string().nullable(),
        unitPrice: z.string(),
        setupPrice: z.string(),
        amount: z.string(),
        requiredDate: day,
        promisedDate: day,
        note: z.string().nullable(),
      }),
    ),
  })
  .openapi("PublicPurchaseOrder");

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

/** Names every field, so a new one in the view never leaks by itself. */
function orderAnswer(
  view: SupplierOrderView,
  company: Awaited<ReturnType<typeof publicCompany>>,
) {
  return {
    company,
    number: view.number,
    revision: view.revision,
    currency: view.currency,
    currencyDigits: currencyDigits(view.currency),
    orderDate: view.orderDate,
    requiredDate: view.requiredDate,
    promisedDate: view.promisedDate,
    supplierReference: view.supplierReference,
    paymentTerms: view.paymentTerms,
    supplierNotes: view.supplierNotes,
    supplierName: view.supplierName,
    contactName: view.contactName,
    buyerName: view.buyerName,
    shipTo: view.shipTo,
    shippingCost: view.shippingCost,
    taxAmount: view.taxAmount,
    subtotal: view.subtotal,
    total: view.total,
    confirmedAt: view.acknowledgedAt,
    confirmedBy: view.acknowledgedBy,
    confirmationNote: view.acknowledgementNote,
    canConfirm: view.canAcknowledge,
    lines: view.lines.map((line) => ({
      id: line.id,
      itemNumber: line.itemNumber,
      description: line.description,
      supplierPartNumber: line.supplierPartNumber,
      quantity: line.quantity,
      unitCode: line.unitCode,
      unitPrice: line.unitPrice,
      setupPrice: line.setupPrice,
      amount: line.amount,
      requiredDate: line.requiredDate,
      promisedDate: line.promisedDate,
      note: line.note,
    })),
  };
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
  });

export default publicSupplier;

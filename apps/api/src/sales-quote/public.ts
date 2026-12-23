import { and, eq } from "drizzle-orm";
import type { MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { salesQuoteTable } from "../database/schema";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
  nullableResponseTimestamp,
  z,
} from "../openapi";
import { pdfLocale } from "../pdf/text";
import { perIpLimit, publicResponseHeaders } from "../public-board/gate";
import { PUBLIC_LIMITS } from "../public-board/limits";
import { currencyDigits } from "../purchase-order/money";
import { runWrite } from "../rfq/run";
import { salesTotals } from "../sales/money";
import { salesSettings } from "../sales/settings";
import { publicCompany } from "../share-link/company";
import {
  lockShareLink,
  markShareLinkAnswered,
  recordShareLinkOpened,
  resolveShareLink,
  type ShareLinkRow,
  shareLinkUnavailable,
} from "../share-link/service";
import { boundedRequestBody } from "../utils/bounded-request-body";
import type { PostingContext } from "../utils/posting";
import { createRateLimiter, enforceRateLimits } from "../utils/rate-limit";
import { workspaceToday } from "../utils/timezone";
import { applyAcceptance, applyLoss } from "./answer";
import { type LockedQuote, loadQuoteLines, lockQuote, stateOf } from "./core";
import { renderQuotePdf } from "./pdf";
import { breakKey, idsFromKeys, lineKey, takenKey } from "./public-keys";
import {
  postalLines,
  type QuoteSnapshot,
  sentSnapshot,
  taxedBreaks,
} from "./snapshot";
import { effectiveStatus } from "./status";
import { MAX_LINES, MAX_TEXT } from "./types";

// The page a customer opens from a quote's link. Mounted at /public-customer
// before the app-wide auth middleware: the link's token authenticates,
// nobody signs in. It comes in the X-Share-Token header, never in the URL, so
// no log keeps it. Everything shown was fixed when the quote was sent; an
// answer names lines and quantities, never a price, and counts once. Lines
// and quantities are named by snapshot keys, never by our ids.

const TAGS = ["Public customer pages"];
const LINK_404 =
  "The link is unknown, over, turned off, or the quote was taken back or replaced";
const MAX_BODY_BYTES = 64 * 1024;

const LINK_READS = createRateLimiter({
  name: "customer-quote-read",
  windowSeconds: 60,
  max: 120,
});
const LINK_WRITES = createRateLimiter({
  name: "customer-quote-write",
  windowSeconds: 60,
  max: 10,
});
const LINK_PDFS = createRateLimiter({
  name: "customer-quote-pdf",
  windowSeconds: 60 * 60,
  max: 60,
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

const who = {
  name: z
    .string()
    .trim()
    .transform((value) => value.replace(/\s+/g, " "))
    .pipe(z.string().min(1).max(MAX_TEXT))
    .openapi({ type: "string", description: "Who answers, as they type it" }),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .max(MAX_TEXT)
    .pipe(z.email())
    .nullish()
    .openapi({ type: "string" }),
  note: z.string().trim().max(2_000).nullish(),
  revision: z.number().int().min(0).openapi({
    description: "The revision the page showed; 409 when it is another one now",
  }),
};

const acceptBody = z
  .strictObject({
    ...who,
    customerPo: z.string().trim().max(MAX_TEXT).nullish().openapi({
      description: "Your own order number",
    }),
    lines: z
      .array(
        z.strictObject({
          lineKey: z.string().min(1).max(16).openapi({ example: "L1" }),
          breakKey: z.string().min(1).max(16).openapi({ example: "L1-2" }),
        }),
      )
      .max(MAX_LINES)
      .openapi({
        description:
          "The lines you take by their keys, each with the key of one of its quantities. Charges are always included.",
      }),
  })
  .openapi("AcceptPublicSalesQuote");
const declineBody = z.strictObject(who).openapi("DeclinePublicSalesQuote");

const day = z.string().nullable();
const quoteSchema = z
  .object({
    company: z.object({
      name: z.string(),
      address: z.array(z.string()),
      phone: z.string().nullable(),
      email: z.string().nullable(),
      website: z.string().nullable(),
    }),
    number: z.string(),
    revision: z.number().int(),
    status: z.enum([
      "open",
      "accepted",
      "partly_accepted",
      "declined",
      "closed",
      "expired",
    ]),
    canAnswer: z.boolean(),
    quoteDate: z.string(),
    expiresOn: day,
    reference: z.string().nullable(),
    customerName: z.string(),
    contactName: z.string().nullable(),
    billTo: z.array(z.string()),
    shipTo: z.array(z.string()),
    ownerName: z.string().nullable(),
    ownerEmail: z.string().nullable(),
    currency: z.string(),
    currencyDigits: z.number().int(),
    taxPercent: z.string(),
    terms: z.string().nullable(),
    notes: z.string().nullable(),
    lines: z.array(
      z.object({
        key: z.string().openapi({
          description: "The line's place on the quote: L1, L2 …",
        }),
        kind: z.enum(["item", "charge"]),
        itemNumber: z.string().nullable(),
        description: z.string(),
        customerPartNumber: z.string().nullable(),
        unitCode: z.string().nullable(),
        noQuote: z.boolean(),
        note: z.string().nullable(),
        acceptedBreakKey: z.string().nullable(),
        taxCode: z.string().nullable(),
        taxRate: z.string().nullable().openapi({
          description:
            "The line's own tax rate; null: the quote's tax percent applies.",
        }),
        breaks: z.array(
          z.object({
            key: z.string().openapi({
              description: "The line and the quantity's place: L1-1, L1-2 …",
            }),
            quantity: z.string(),
            unitPrice: z.string(),
            discountPercent: z.string(),
            amount: z.string(),
            leadTimeDays: z.number().int().nullable(),
          }),
        ),
      }),
    ),
    answer: z
      .object({
        answeredAt: nullableResponseTimestamp,
        name: z.string().nullable(),
        customerPo: z.string().nullable(),
        note: z.string().nullable(),
        subtotal: z.string(),
        taxAmount: z.string(),
        total: z.string(),
      })
      .nullable(),
  })
  .openapi("PublicSalesQuote");

const refusals = {
  404: errorResponse(LINK_404),
  429: errorResponse("Too many requests; see Retry-After"),
};
const writeRefusals = {
  ...refusals,
  400: errorResponse("An invalid field, or something that was not offered"),
  409: errorResponse("Answered already, expired, or online answers are off"),
  413: errorResponse("The answer is too large"),
};
const json = <T extends z.ZodType>(schema: T) => ({
  required: true,
  content: { "application/json": { schema } },
});

const getQuoteRoute = createRoute({
  method: "get",
  operationId: "getPublicSalesQuote",
  path: "/quote",
  tags: TAGS,
  summary: "Get a sales quote by link",
  description:
    "The quote as it was sent, and the answer if there is one. Nothing internal: no costs, no internal notes, no other quotes.",
  security: [],
  middleware: read,
  request: { headers: tokenHeader },
  responses: { 200: jsonResponse("The quote", quoteSchema), ...refusals },
});

const pdfRoute = createRoute({
  method: "get",
  operationId: "getPublicSalesQuotePdf",
  path: "/quote/pdf",
  tags: TAGS,
  summary: "Download a sales quote by link",
  description: "The quote as it was sent, as a PDF.",
  security: [],
  middleware: read,
  request: {
    headers: tokenHeader,
    query: z.object({ locale: z.string().max(35).optional() }),
  },
  responses: {
    200: {
      description: "The PDF file",
      content: {
        "application/pdf": {
          schema: { type: "string" as const, format: "binary" },
        },
      },
    },
    ...refusals,
  },
});

const acceptRoute = createRoute({
  method: "post",
  operationId: "acceptPublicSalesQuote",
  path: "/quote/accept",
  tags: TAGS,
  summary: "Accept a sales quote by link",
  description:
    "Takes the chosen lines, each with one quantity, at the prices that were sent. The first answer counts; a second one is refused (409).",
  security: [],
  middleware: write,
  request: { headers: tokenHeader, body: json(acceptBody) },
  responses: {
    200: jsonResponse("The answered quote", quoteSchema),
    ...writeRefusals,
  },
});

const declineRoute = createRoute({
  method: "post",
  operationId: "declinePublicSalesQuote",
  path: "/quote/decline",
  tags: TAGS,
  summary: "Decline a sales quote by link",
  description:
    "Says no, with a reason if you like. The first answer counts; a second one is refused (409).",
  security: [],
  middleware: write,
  request: { headers: tokenHeader, body: json(declineBody) },
  responses: {
    200: jsonResponse("The answered quote", quoteSchema),
    ...writeRefusals,
  },
});

/** The quote of a link with what was sent; else the one neutral 404. */
async function sharedQuote(link: ShareLinkRow) {
  const [quote] = await db
    .select()
    .from(salesQuoteTable)
    .where(
      and(
        eq(salesQuoteTable.id, link.recordId),
        eq(salesQuoteTable.workspaceId, link.workspaceId),
      ),
    )
    .limit(1);
  const offer = quote && sentSnapshot(quote);
  if (
    !offer ||
    quote.status === "draft" ||
    quote.status === "cancelled" ||
    quote.status === "replaced"
  ) {
    throw shareLinkUnavailable();
  }
  return { quote, offer };
}

async function openLink(
  token: string | undefined,
  limit: typeof LINK_READS,
): Promise<ShareLinkRow> {
  const link = await resolveShareLink(token, "sales_quote");
  await enforceRateLimits([[limit, link.id]]);
  return link;
}

async function publicView(link: ShareLinkRow) {
  const { quote, offer } = await sharedQuote(link);
  const [lines, company, settings, today] = await Promise.all([
    loadQuoteLines(db, quote.id),
    publicCompany(db, link.workspaceId),
    salesSettings(db, link.workspaceId),
    workspaceToday(link.workspaceId),
  ]);
  const taken = new Map(lines.map((line) => [line.id, line.acceptedBreakId]));
  // The customer's own answer is shown back; what we wrote down ourselves
  // may hold words meant for us.
  const own = quote.answerRecordedBy === null;
  const status = publicStatus(effectiveStatus(quote, today), own);
  return {
    company,
    status,
    canAnswer: status === "open" && settings.onlineAnswers,
    ...offerText(offer, taken),
    answer: quote.answeredAt
      ? {
          answeredAt: quote.answeredAt,
          name: quote.answeredByName,
          customerPo: quote.customerPo,
          note: own ? (quote.answerNote ?? quote.lostNote) : null,
          ...takenTotals(offer, taken),
        }
      : null,
  };
}

function publicStatus(
  status: ReturnType<typeof effectiveStatus>,
  own: boolean,
): z.infer<typeof quoteSchema>["status"] {
  switch (status) {
    case "sent":
      return "open";
    case "accepted":
    case "partly_accepted":
    case "expired":
      return status;
    case "lost":
      return own ? "declined" : "closed";
    default:
      return "closed";
  }
}

function takenTotals(
  offer: QuoteSnapshot,
  taken: ReadonlyMap<string, string | null>,
) {
  const { subtotal, tax, total } = salesTotals(
    offer.lines.flatMap(
      (line) =>
        taxedBreaks(line).find((entry) => entry.id === taken.get(line.id)) ??
        [],
    ),
    offer.taxPercent,
    offer.currency,
  );
  return { subtotal, taxAmount: tax, total };
}

/** Names every field, so a new one in the snapshot never leaks by itself. */
function offerText(
  offer: QuoteSnapshot,
  taken: ReadonlyMap<string, string | null>,
) {
  return {
    number: offer.number,
    revision: offer.revision,
    quoteDate: offer.quoteDate,
    expiresOn: offer.expiresOn,
    reference: offer.reference,
    customerName: offer.customer.name,
    contactName: offer.contact?.name ?? null,
    billTo: postalLines(offer.billTo),
    shipTo: postalLines(offer.shipTo),
    ownerName: offer.owner?.name ?? null,
    ownerEmail: offer.owner?.email ?? null,
    currency: offer.currency,
    currencyDigits: currencyDigits(offer.currency),
    taxPercent: offer.taxPercent,
    terms: offer.terms,
    notes: offer.customerNotes,
    lines: offer.lines.map((line, lineIndex) => ({
      key: lineKey(lineIndex),
      kind: line.kind,
      itemNumber: line.itemNumber,
      description: line.description,
      customerPartNumber: line.customerPartNumber,
      unitCode: line.unitCode,
      noQuote: line.noQuote,
      note: line.note,
      acceptedBreakKey: takenKey(offer, lineIndex, taken.get(line.id)),
      taxCode: line.taxCode ?? null,
      taxRate: line.taxRate ?? null,
      breaks: line.breaks.map((entry, breakIndex) => ({
        key: breakKey(lineIndex, breakIndex),
        quantity: entry.quantity,
        unitPrice: entry.unitPrice,
        discountPercent: entry.discountPercent,
        amount: entry.amount,
        leadTimeDays: entry.leadTimeDays,
      })),
    })),
  };
}

/**
 * One transaction: the quote locked first, then the link read again, so a
 * link turned off a moment ago, or a second answer, writes nothing.
 */
async function answer(
  link: ShareLinkRow,
  revision: number,
  write: (context: PostingContext, state: LockedQuote) => Promise<void>,
) {
  // Taken back since: the neutral 404, not "can't be answered".
  await sharedQuote(link);
  await runWrite("Answering a quote", async (context) => {
    const { tx } = context;
    const quote = await lockQuote(tx, link.workspaceId, link.recordId);
    if (!quote) throw shareLinkUnavailable();
    await lockShareLink(context, link.id);
    const { onlineAnswers } = await salesSettings(tx, link.workspaceId);
    if (!onlineAnswers || quote.revision !== revision) {
      throw new HTTPException(409, {
        message: "This quote can't be answered here now. Please contact us.",
      });
    }
    await write(context, await stateOf(tx, quote));
    await markShareLinkAnswered(context, link.id);
  });
}

const router = apiRouter<BaseVariables>();
router.use("*", publicResponseHeaders());

const publicCustomerQuote = router
  .openapi(getQuoteRoute, async (c) => {
    const link = await openLink(
      c.req.valid("header")["x-share-token"],
      LINK_READS,
    );
    const view = await publicView(link);
    await recordShareLinkOpened(link.id);
    return c.json(view, 200);
  })
  .openapi(pdfRoute, async (c) => {
    const link = await openLink(
      c.req.valid("header")["x-share-token"],
      LINK_PDFS,
    );
    const { quote } = await sharedQuote(link);
    const pdf = await renderQuotePdf({
      quote,
      prices: true,
      locale: pdfLocale(c.req.valid("query").locale),
    });
    return new Response(new Uint8Array(pdf.bytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${pdf.fileName}"`,
        "Cache-Control": "no-store",
      },
    });
  })
  .openapi(acceptRoute, async (c) => {
    const link = await openLink(
      c.req.valid("header")["x-share-token"],
      LINK_WRITES,
    );
    const { revision, ...body } = c.req.valid("json");
    await answer(link, revision, (context, state) =>
      applyAcceptance(context, state, {
        ...body,
        lines: idsFromKeys(
          sentSnapshot(state.quote) ?? { lines: [] },
          body.lines,
        ),
        userId: null,
      }),
    );
    return c.json(await publicView(link), 200);
  })
  .openapi(declineRoute, async (c) => {
    const link = await openLink(
      c.req.valid("header")["x-share-token"],
      LINK_WRITES,
    );
    const { revision, ...body } = c.req.valid("json");
    await answer(link, revision, (context, state) =>
      applyLoss(context, state, { ...body, userId: null }),
    );
    return c.json(await publicView(link), 200);
  });

export default publicCustomerQuote;

import type { Context, MiddlewareHandler } from "hono";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
  nullableResponseTimestamp,
  z,
} from "../openapi";
import type { RenderedPdf } from "../pdf/service";
import { requestLocale } from "../project-template/create";
import { perIpLimit, publicResponseHeaders } from "../public-board/gate";
import { clientIp, PUBLIC_LIMITS } from "../public-board/limits";
import {
  confirmBody,
  declineBody,
  publicOrderSchema,
  publicQuoteSchema,
  submitBody,
} from "../share-link/public-shapes";
import { boundedRequestBody } from "../utils/bounded-request-body";
import { createRateLimiter, enforceRateLimits } from "../utils/rate-limit";
import {
  acceptInvite,
  inviteDetails,
  type PortalScope,
  resolveSession,
  signIn,
  signOut,
} from "./session";
import { emailKey } from "./tokens";
import {
  INVITE_UNAVAILABLE,
  MAX_PASSWORD,
  MIN_PASSWORD,
  RECORD_UNAVAILABLE,
  SESSION_REFUSED,
  SIGN_IN_REFUSED,
} from "./types";
import {
  answerPortalQuote,
  confirmPortalOrder,
  declinePortalQuote,
  listPortalCorrectiveActions,
  listPortalDocuments,
  listPortalOrders,
  listPortalQuotes,
  portalHome,
  portalOrder,
  portalOrderPdf,
  portalQuote,
  portalQuotePdf,
} from "./view";

// The supplier portal: a supplier contact's own sign-in, mounted under
// /public-supplier/portal before the app-wide auth middleware. It is kept
// apart from the workspace: no Better Auth session, no member, no cookie.
// The session token comes in the X-Supplier-Session header and the invite
// token in X-Portal-Invite, so no address, log or proxy records either.
//
// Limits count per IP before anything is looked up, then per email (sign-in)
// or per account (everything after). Every portal request goes through
// `session` below: the session, the account, its supplier, the portal
// setting and the Purchasing app are checked each time, and every read
// names the workspace and the supplier.

const TAGS = ["Supplier portal"];
const TOO_MANY = "Too many requests; see Retry-After";
const MAX_BODY_BYTES = 512 * 1024;

const SIGN_IN_IP = createRateLimiter({
  name: "supplier-portal-sign-in-ip",
  windowSeconds: 60,
  max: 10,
});
// Counted before the password is checked, so the small limit is per address:
// on the email alone, a stranger's guesses would keep its owner out.
const SIGN_IN_EMAIL_IP = createRateLimiter({
  name: "supplier-portal-sign-in-email-ip",
  windowSeconds: 15 * 60,
  max: 10,
});
/** Guesses at one email from many addresses together. */
const SIGN_IN_EMAIL = createRateLimiter({
  name: "supplier-portal-sign-in-email",
  windowSeconds: 15 * 60,
  max: 200,
});
const INVITE_IP = createRateLimiter({
  name: "supplier-portal-invite-ip",
  windowSeconds: 60,
  max: 20,
});
const ACCOUNT_READS = createRateLimiter({
  name: "supplier-portal-read",
  windowSeconds: 60,
  max: 240,
});
/** Rendering a PDF costs far more than a read. */
const ACCOUNT_PDFS = createRateLimiter({
  name: "supplier-portal-pdf",
  windowSeconds: 60,
  max: 30,
});
const ACCOUNT_WRITES = createRateLimiter({
  name: "supplier-portal-write",
  windowSeconds: 60,
  max: 20,
});
const ACCOUNT_WRITES_DAY = createRateLimiter({
  name: "supplier-portal-write-day",
  windowSeconds: 24 * 60 * 60,
  max: 300,
});

type Variables = BaseVariables & { portal: PortalScope };

/** Resolves the session, and counts the account's own limits. */
function session(use: "read" | "pdf" | "write"): MiddlewareHandler {
  return async (c, next) => {
    const scope = await resolveSession(c.req.header("x-supplier-session"));
    await enforceRateLimits(
      use === "write"
        ? [
            [ACCOUNT_WRITES, scope.accountId],
            [ACCOUNT_WRITES_DAY, scope.accountId],
          ]
        : [[use === "pdf" ? ACCOUNT_PDFS : ACCOUNT_READS, scope.accountId]],
    );
    c.set("portal", scope);
    return next();
  };
}

const read: MiddlewareHandler[] = [
  perIpLimit(PUBLIC_LIMITS.read),
  session("read"),
];
const readPdf: MiddlewareHandler[] = [
  perIpLimit(PUBLIC_LIMITS.read),
  session("pdf"),
];
const write: MiddlewareHandler[] = [
  perIpLimit(PUBLIC_LIMITS.write),
  boundedRequestBody(MAX_BODY_BYTES),
  session("write"),
];
const signInLimits: MiddlewareHandler = async (c, next) => {
  await enforceRateLimits([[SIGN_IN_IP, clientIp(c)]]);
  return next();
};
const inviteLimits: MiddlewareHandler = async (c, next) => {
  await enforceRateLimits([[INVITE_IP, clientIp(c)]]);
  return next();
};

const sessionHeader = z.object({
  "x-supplier-session": z.string().optional().openapi({
    description: "The token sign-in gave back",
  }),
});
const inviteHeader = z.object({
  "x-portal-invite": z.string().optional().openapi({
    description: "The token at the end of the invite's address",
  }),
});
const json = <T extends z.ZodType>(schema: T) => ({
  required: true,
  content: { "application/json": { schema } },
});
const id = z.string().min(1).max(64);
const orderParam = z.object({ orderId: id });
const quoteParam = z.object({ quoteId: id });
const localeQuery = z.object({
  locale: z.string().max(35).optional().openapi({
    description: "The language of the PDF; else the browser's",
  }),
});

const refused = {
  401: errorResponse(SESSION_REFUSED),
  429: errorResponse(TOO_MANY),
};
const gone = { ...refused, 404: errorResponse(RECORD_UNAVAILABLE) };
const writeRefusals = {
  ...gone,
  400: errorResponse("An invalid field"),
  409: errorResponse("Closed, or changed since the page was opened"),
  413: errorResponse("The answer is too large"),
};
const pdfResponse = {
  description: "The PDF file",
  content: {
    "application/pdf": {
      schema: { type: "string" as const, format: "binary" },
    },
  },
};

const password = z
  .string()
  .min(MIN_PASSWORD)
  .max(MAX_PASSWORD)
  .openapi({ description: `${MIN_PASSWORD} to ${MAX_PASSWORD} characters` });

const sessionSchema = z
  .object({
    token: z.string().openapi({
      description:
        "Send it in X-Supplier-Session. Shown once; only its hash is kept",
    }),
    expiresAt: z.string(),
  })
  .openapi("SupplierPortalSession");

const signInBody = z
  .strictObject({
    email: z.string().trim().min(3).max(320),
    password: z.string().min(1).max(MAX_PASSWORD),
    accountId: id.nullish().openapi({
      description: "Which company, when one email has several",
    }),
  })
  .openapi("SupplierPortalSignIn");

const signInSchema = z
  .object({
    session: sessionSchema.nullable(),
    choices: z
      .array(z.object({ accountId: z.string(), company: z.string() }))
      .nullable(),
  })
  .openapi("SupplierPortalSignInResult");

const inviteSchema = z
  .object({
    company: z.string(),
    supplierName: z.string(),
    contactName: z.string().nullable(),
    email: z.string(),
    reset: z.boolean(),
  })
  .openapi("SupplierPortalInvite");

const companySchema = z.object({
  name: z.string(),
  address: z.array(z.string()),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  website: z.string().nullable(),
});

const homeSchema = z
  .object({
    company: companySchema,
    supplierName: z.string(),
    contactName: z.string().nullable(),
  })
  .openapi("SupplierPortalHome");

const day = z.string().nullable();
const orderListSchema = z
  .object({
    orders: z.array(
      z.object({
        id: z.string(),
        number: z.string(),
        revision: z.number().int(),
        status: z.enum(["open", "partly_received", "received", "closed"]),
        orderDate: day,
        requiredDate: day,
        promisedDate: day,
        confirmedAt: nullableResponseTimestamp,
        currency: z.string(),
        total: z.string(),
      }),
    ),
  })
  .openapi("SupplierPortalOrders");

const quoteListSchema = z
  .object({
    quotes: z.array(
      z.object({
        id: z.string(),
        number: z.string(),
        title: z.string().nullable(),
        dueDate: day,
        status: z.enum(["open", "submitted", "declined", "closed"]),
        canAnswer: z.boolean(),
        submittedAt: nullableResponseTimestamp,
      }),
    ),
  })
  .openapi("SupplierPortalQuotes");

const documentListSchema = z
  .object({
    documents: z.array(
      z.object({
        kind: z.enum(["purchase_order", "request_for_quote"]),
        recordId: z.string(),
        number: z.string(),
        revision: z.number().int().nullable(),
      }),
    ),
  })
  .openapi("SupplierPortalDocuments");

const correctiveActionListSchema = z
  .object({
    correctiveActions: z.array(
      z.object({
        id: z.string(),
        number: z.string(),
        title: z.string(),
        status: z.enum(["open", "answered", "closed"]),
        dueDate: day,
      }),
    ),
  })
  .openapi("SupplierPortalCorrectiveActions");

const signInRoute = createRoute({
  method: "post",
  operationId: "signInSupplierPortal",
  path: "/sign-in",
  tags: TAGS,
  summary: "Sign in to the supplier portal",
  description:
    "With the email and password of a supplier portal account. One email with accounts at several companies on this server gets the list to choose from (choices) and signs in again with accountId. Every refusal is the same 401, whatever the reason; repeated wrong passwords lock the account for a while.",
  security: [],
  middleware: [signInLimits, boundedRequestBody(16 * 1024)],
  request: { body: json(signInBody) },
  responses: {
    200: jsonResponse(
      "A session, or the companies to choose from",
      signInSchema,
    ),
    400: errorResponse("An invalid field"),
    401: errorResponse(SIGN_IN_REFUSED),
    429: errorResponse(TOO_MANY),
  },
});

const getInviteRoute = createRoute({
  method: "get",
  operationId: "getSupplierPortalInvite",
  path: "/invite",
  tags: TAGS,
  summary: "Get a supplier portal invite",
  description:
    "Who sent the invite and the email it signs in with, for the page where the contact chooses a password.",
  security: [],
  middleware: [inviteLimits],
  request: { headers: inviteHeader },
  responses: {
    200: jsonResponse("The invite", inviteSchema),
    404: errorResponse(INVITE_UNAVAILABLE),
    429: errorResponse(TOO_MANY),
  },
});

const acceptInviteRoute = createRoute({
  method: "post",
  operationId: "acceptSupplierPortalInvite",
  path: "/invite/accept",
  tags: TAGS,
  summary: "Accept a supplier portal invite",
  description:
    "Sets the password, signs in and uses up the invite. For an account in use it replaces the password and ends its other sessions.",
  security: [],
  middleware: [inviteLimits, boundedRequestBody(16 * 1024)],
  request: {
    headers: inviteHeader,
    body: json(
      z.strictObject({ password }).openapi("AcceptSupplierPortalInvite"),
    ),
  },
  responses: {
    200: jsonResponse("The new session", sessionSchema),
    400: errorResponse("An invalid field"),
    404: errorResponse(INVITE_UNAVAILABLE),
    429: errorResponse(TOO_MANY),
  },
});

const signOutRoute = createRoute({
  method: "post",
  operationId: "signOutSupplierPortal",
  path: "/sign-out",
  tags: TAGS,
  summary: "Sign out of the supplier portal",
  description: "Ends this session only.",
  security: [],
  middleware: write,
  request: { headers: sessionHeader },
  responses: {
    200: jsonResponse("Signed out", z.object({ ok: z.literal(true) })),
    ...refused,
  },
});

const homeRoute = createRoute({
  method: "get",
  operationId: "getSupplierPortalHome",
  path: "/me",
  tags: TAGS,
  summary: "Get the supplier portal's header",
  description: "The buyer's company, and the supplier and contact signed in.",
  security: [],
  middleware: read,
  request: { headers: sessionHeader },
  responses: { 200: jsonResponse("Who and where", homeSchema), ...refused },
});

const listOrdersRoute = createRoute({
  method: "get",
  operationId: "listSupplierPortalOrders",
  path: "/orders",
  tags: TAGS,
  summary: "List the supplier's purchase orders",
  description:
    "Orders sent to this supplier, newest first, as last sent. Never drafts, orders in approval before their first release, or cancelled ones.",
  security: [],
  middleware: read,
  request: { headers: sessionHeader },
  responses: { 200: jsonResponse("The orders", orderListSchema), ...refused },
});

const getOrderRoute = createRoute({
  method: "get",
  operationId: "getSupplierPortalOrder",
  path: "/orders/{orderId}",
  tags: TAGS,
  summary: "Get one of the supplier's purchase orders",
  description: "The same page as the order's confirmation link.",
  security: [],
  middleware: read,
  request: { headers: sessionHeader, params: orderParam },
  responses: { 200: jsonResponse("The order", publicOrderSchema), ...gone },
});

const confirmOrderRoute = createRoute({
  method: "post",
  operationId: "confirmSupplierPortalOrder",
  path: "/orders/{orderId}/confirm",
  tags: TAGS,
  summary: "Confirm one of the supplier's purchase orders",
  description:
    "Says the order was received and when it arrives, as on the confirmation link. Refused (409) when the buyer released a newer revision.",
  security: [],
  middleware: write,
  request: {
    headers: sessionHeader,
    params: orderParam,
    body: json(confirmBody),
  },
  responses: {
    200: jsonResponse("The confirmed order", publicOrderSchema),
    ...writeRefusals,
  },
});

const orderPdfRoute = createRoute({
  method: "get",
  operationId: "getSupplierPortalOrderPdf",
  path: "/orders/{orderId}/pdf",
  tags: TAGS,
  summary: "Download a purchase order as PDF",
  description: "The order as last sent to the supplier.",
  security: [],
  middleware: readPdf,
  request: { headers: sessionHeader, params: orderParam, query: localeQuery },
  responses: { 200: pdfResponse, ...gone },
});

const listQuotesRoute = createRoute({
  method: "get",
  operationId: "listSupplierPortalQuotes",
  path: "/quotes",
  tags: TAGS,
  summary: "List the supplier's requests for quote",
  description:
    "Requests this supplier was asked to price, newest first, with whether an answer is still taken.",
  security: [],
  middleware: read,
  request: { headers: sessionHeader },
  responses: { 200: jsonResponse("The requests", quoteListSchema), ...refused },
});

const getQuoteRoute = createRoute({
  method: "get",
  operationId: "getSupplierPortalQuote",
  path: "/quotes/{quoteId}",
  tags: TAGS,
  summary: "Get one of the supplier's requests for quote",
  description: "The same page as the request's quote link.",
  security: [],
  middleware: read,
  request: { headers: sessionHeader, params: quoteParam },
  responses: { 200: jsonResponse("The request", publicQuoteSchema), ...gone },
});

const submitQuoteRoute = createRoute({
  method: "post",
  operationId: "submitSupplierPortalQuote",
  path: "/quotes/{quoteId}",
  tags: TAGS,
  summary: "Answer one of the supplier's requests for quote",
  description:
    "Sends the prices of every line, as on the quote link. Sending again replaces the answer until the buyer settles it.",
  security: [],
  middleware: write,
  request: {
    headers: sessionHeader,
    params: quoteParam,
    body: json(submitBody),
  },
  responses: {
    200: jsonResponse("The saved answer", publicQuoteSchema),
    ...writeRefusals,
    422: errorResponse("No line has a price"),
  },
});

const declineQuoteRoute = createRoute({
  method: "post",
  operationId: "declineSupplierPortalQuote",
  path: "/quotes/{quoteId}/decline",
  tags: TAGS,
  summary: "Decline one of the supplier's requests for quote",
  description:
    "The supplier says they won't quote, with a reason if they like.",
  security: [],
  middleware: write,
  request: {
    headers: sessionHeader,
    params: quoteParam,
    body: json(declineBody),
  },
  responses: {
    200: jsonResponse("The declined request", publicQuoteSchema),
    ...writeRefusals,
  },
});

const quotePdfRoute = createRoute({
  method: "get",
  operationId: "getSupplierPortalQuotePdf",
  path: "/quotes/{quoteId}/pdf",
  tags: TAGS,
  summary: "Download a request for quote as PDF",
  description: "This supplier's copy of the request.",
  security: [],
  middleware: readPdf,
  request: { headers: sessionHeader, params: quoteParam, query: localeQuery },
  responses: { 200: pdfResponse, ...gone },
});

const listDocumentsRoute = createRoute({
  method: "get",
  operationId: "listSupplierPortalDocuments",
  path: "/documents",
  tags: TAGS,
  summary: "List the supplier's documents",
  description:
    "The PDFs the supplier may download: each order as last sent and each request for quote.",
  security: [],
  middleware: read,
  request: { headers: sessionHeader },
  responses: {
    200: jsonResponse("The documents", documentListSchema),
    ...refused,
  },
});

const listCorrectiveActionsRoute = createRoute({
  method: "get",
  operationId: "listSupplierPortalCorrectiveActions",
  path: "/corrective-actions",
  tags: TAGS,
  summary: "List the supplier's corrective action requests",
  description:
    "Requests from Quality that this supplier answers. Empty while the workspace has none.",
  security: [],
  middleware: read,
  request: { headers: sessionHeader },
  responses: {
    200: jsonResponse("The requests", correctiveActionListSchema),
    ...refused,
  },
});

function pdf(rendered: RenderedPdf) {
  return new Response(new Uint8Array(rendered.bytes), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${rendered.fileName}"`,
      "Cache-Control": "no-store",
    },
  });
}

const scopeOf = (c: Context<{ Variables: Variables }>) => c.get("portal");
const asSession = (session: { token: string; expiresAt: Date }) => ({
  token: session.token,
  expiresAt: session.expiresAt.toISOString(),
});

const router = apiRouter<Variables>();
router.use("*", publicResponseHeaders());

const supplierPortalPublic = router
  .openapi(signInRoute, async (c) => {
    const body = c.req.valid("json");
    const email = emailKey(body.email);
    await enforceRateLimits([
      [SIGN_IN_EMAIL_IP, `${email}:${clientIp(c)}`],
      [SIGN_IN_EMAIL, email],
    ]);
    const result = await signIn(body);
    return c.json(
      {
        session: result.session ? asSession(result.session) : null,
        choices: result.choices,
      },
      200,
    );
  })
  .openapi(getInviteRoute, async (c) => {
    return c.json(
      await inviteDetails(c.req.valid("header")["x-portal-invite"]),
      200,
    );
  })
  .openapi(acceptInviteRoute, async (c) => {
    const session = await acceptInvite({
      token: c.req.valid("header")["x-portal-invite"],
      password: c.req.valid("json").password,
    });
    return c.json(asSession(session), 200);
  })
  .openapi(signOutRoute, async (c) => {
    await signOut(scopeOf(c));
    return c.json({ ok: true as const }, 200);
  })
  .openapi(homeRoute, async (c) => c.json(await portalHome(scopeOf(c)), 200))
  .openapi(listOrdersRoute, async (c) =>
    c.json({ orders: await listPortalOrders(scopeOf(c)) }, 200),
  )
  .openapi(getOrderRoute, async (c) =>
    c.json(await portalOrder(scopeOf(c), c.req.valid("param").orderId), 200),
  )
  .openapi(confirmOrderRoute, async (c) =>
    c.json(
      await confirmPortalOrder(
        scopeOf(c),
        c.req.valid("param").orderId,
        c.req.valid("json"),
      ),
      200,
    ),
  )
  .openapi(orderPdfRoute, async (c) =>
    pdf(
      await portalOrderPdf(
        scopeOf(c),
        c.req.valid("param").orderId,
        await requestLocale(c, c.req.valid("query").locale),
      ),
    ),
  )
  .openapi(listQuotesRoute, async (c) =>
    c.json({ quotes: await listPortalQuotes(scopeOf(c)) }, 200),
  )
  .openapi(getQuoteRoute, async (c) =>
    c.json(await portalQuote(scopeOf(c), c.req.valid("param").quoteId), 200),
  )
  .openapi(submitQuoteRoute, async (c) =>
    c.json(
      await answerPortalQuote(
        scopeOf(c),
        c.req.valid("param").quoteId,
        c.req.valid("json"),
      ),
      200,
    ),
  )
  .openapi(declineQuoteRoute, async (c) =>
    c.json(
      await declinePortalQuote(
        scopeOf(c),
        c.req.valid("param").quoteId,
        c.req.valid("json"),
      ),
      200,
    ),
  )
  .openapi(quotePdfRoute, async (c) =>
    pdf(
      await portalQuotePdf(
        scopeOf(c),
        c.req.valid("param").quoteId,
        await requestLocale(c, c.req.valid("query").locale),
      ),
    ),
  )
  .openapi(listDocumentsRoute, async (c) =>
    c.json({ documents: await listPortalDocuments(scopeOf(c)) }, 200),
  )
  .openapi(listCorrectiveActionsRoute, async (c) =>
    c.json(
      { correctiveActions: await listPortalCorrectiveActions(scopeOf(c)) },
      200,
    ),
  );

export default supplierPortalPublic;

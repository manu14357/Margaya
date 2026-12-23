import type { MiddlewareHandler } from "hono";
import db from "../database";
import {
  apiRouter,
  createRoute,
  errorResponse,
  jsonResponse,
  nullableResponseTimestamp,
  responseTimestamp,
  z,
} from "../openapi";
import { perIpLimit, publicResponseHeaders } from "../public-board/gate";
import { PUBLIC_LIMITS } from "../public-board/limits";
import { contentDisposition } from "../record-file/disposition";
import { publicCompany } from "../share-link/company";
import {
  recordShareLinkOpened,
  resolveShareLink,
  shareLinkUnavailable,
} from "../share-link/service";
import { createRateLimiter, enforceRateLimits } from "../utils/rate-limit";
import { openPortalFile, portalFiles } from "./files";
import "./records";
import { type PortalScope, portalScope } from "./scope";
import { portalInvoices, portalJobs, portalOrders, portalQuotes } from "./view";

// The portal of one customer: read-only, opened by a link, nobody signs in.
// Mounted under /public-customer before the app-wide auth middleware.
//
// The token comes in the X-Share-Token header, never in the URL, so request
// logs, error reports and proxies don't record it. Guessing is bounded by
// the per-IP limit, which counts before the token is looked at; one link has
// limits of its own. The page names our numbers but none of our ids; a file
// has the id of its sharing mark, which opens nothing without the token.

const TAGS = ["Public customer pages"];

const LINK_READS = createRateLimiter({
  name: "customer-portal-read",
  windowSeconds: 60,
  max: 120,
});
const LINK_FILES = createRateLimiter({
  name: "customer-portal-file",
  windowSeconds: 60,
  max: 60,
});

const read: MiddlewareHandler[] = [perIpLimit(PUBLIC_LIMITS.read)];

// Optional here, so a request without it gets the same 404 as a wrong one.
const tokenHeader = z.object({
  "x-share-token": z.string().optional().openapi({
    description: "The token at the end of the page's address",
  }),
});

const day = z.string().nullable();
const price = z.string().nullable().openapi({
  description: "Null unless the link shows prices.",
});

const portalSchema = z
  .object({
    company: z.object({
      name: z.string(),
      address: z.array(z.string()),
      phone: z.string().nullable(),
      email: z.string().nullable(),
      website: z.string().nullable(),
    }),
    customerName: z.string(),
    pricesShown: z.boolean(),
    orders: z
      .array(
        z.object({
          number: z.string(),
          status: z.enum(["open", "partly_shipped", "shipped", "closed"]),
          customerPo: z.string().nullable(),
          orderDate: day,
          promisedDate: day,
          currency: price,
          total: price,
          lines: z.array(
            z.object({
              kind: z.enum(["item", "charge"]),
              itemNumber: z.string().nullable(),
              description: z.string(),
              customerPartNumber: z.string().nullable(),
              unitCode: z.string().nullable(),
              quantity: z.string(),
              shippedQuantity: z.string(),
              closedShort: z.boolean(),
              promisedDate: day,
              amount: price,
            }),
          ),
          shipments: z.array(
            z.object({
              number: z.string(),
              shippedOn: day,
              carrier: z.string().nullable(),
              trackingNumber: z.string().nullable(),
            }),
          ),
        }),
      )
      .openapi({ description: "Confirmed orders, open or recently closed." }),
    quotes: z
      .array(
        z.object({
          number: z.string(),
          revision: z.number().int(),
          sentAt: nullableResponseTimestamp,
          expiresOn: day,
          reference: z.string().nullable(),
          currency: price,
          lines: z.array(
            z.object({
              itemNumber: z.string().nullable(),
              description: z.string(),
              unitCode: z.string().nullable(),
              quantities: z.array(
                z.object({ quantity: z.string(), amount: price }),
              ),
            }),
          ),
        }),
      )
      .openapi({ description: "Quotes that wait for an answer, as sent." }),
    jobs: z
      .array(
        z.object({
          number: z.string(),
          status: z.enum(["open", "in_progress", "on_hold", "completed"]),
          customerReference: z.string().nullable(),
          message: z.string().nullable(),
          estimateWaiting: z.boolean(),
          openedAt: responseTimestamp,
          completedAt: nullableResponseTimestamp,
          unitName: z.string().nullable(),
          serialNumber: z.string().nullable(),
        }),
      )
      .openapi({ description: "Service jobs, open or recently completed." }),
    invoices: z
      .array(
        z.object({
          number: z.string(),
          invoiceDate: z.string(),
          dueDate: z.string(),
          overdue: z.boolean(),
          customerPo: z.string().nullable(),
          orderNumber: z.string().nullable(),
          currency: z.string(),
          total: z.string(),
        }),
      )
      .openapi({
        description:
          "Invoices sent and not paid, overdue ones included. Always empty unless the link shows prices.",
      }),
    files: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        type: z.enum(["image", "pdf"]),
        size: z.number(),
        sharedAt: responseTimestamp,
        about: z.string().nullable().openapi({
          description: "The number of the order, job or unit it belongs to.",
        }),
      }),
    ),
  })
  .openapi("PublicCustomerPortal");

const refusals = {
  404: errorResponse(
    "The link is unknown, over or turned off, or the file isn't shared",
  ),
  429: errorResponse("Too many requests; see Retry-After"),
};

const getPortalRoute = createRoute({
  method: "get",
  operationId: "getPublicCustomerPortal",
  path: "/portal",
  tags: TAGS,
  summary: "Get a customer's portal by link",
  description:
    "One customer's open and recent orders with their shipments, quotes waiting for an answer, service jobs and the files shared with it. Only what the person who made the link may still read, and nothing once they may no longer share the customer. Prices only when the link was made to show them and its maker may still see them.",
  security: [],
  middleware: read,
  request: { headers: tokenHeader },
  responses: { 200: jsonResponse("The portal", portalSchema), ...refusals },
});

const getFileRoute = createRoute({
  method: "get",
  operationId: "getPublicCustomerPortalFile",
  path: "/portal/files/{fileId}",
  tags: TAGS,
  summary: "Download a file of a customer's portal",
  description:
    "An image or PDF someone shared with this customer, always as a download.",
  security: [],
  middleware: read,
  request: {
    headers: tokenHeader,
    params: z.object({ fileId: z.string().min(1).max(64) }),
  },
  responses: {
    200: {
      description: "The file",
      content: {
        "application/octet-stream": {
          schema: { type: "string" as const, format: "binary" },
        },
      },
    },
    ...refusals,
  },
});

async function portal(scope: PortalScope) {
  const [company, orders, quotes, jobs, invoices, files] = await Promise.all([
    publicCompany(db, scope.workspaceId),
    portalOrders(scope),
    portalQuotes(scope),
    portalJobs(scope),
    portalInvoices(scope),
    portalFiles(scope),
  ]);
  return {
    company,
    customerName: scope.customerName,
    pricesShown: scope.prices,
    orders,
    quotes,
    jobs,
    invoices,
    files: files.map((file) => ({
      id: file.id,
      name: file.fileName,
      type: file.mimeType.toLowerCase().startsWith("image/")
        ? ("image" as const)
        : ("pdf" as const),
      size: file.size,
      sharedAt: file.sharedAt,
      about: file.about,
    })),
  };
}

const router = apiRouter();
router.use("*", publicResponseHeaders());

const customerPortal = router
  .openapi(getPortalRoute, async (c) => {
    const link = await resolveShareLink(
      c.req.valid("header")["x-share-token"],
      "portal",
    );
    await enforceRateLimits([[LINK_READS, link.id]]);
    const body = await portal(await portalScope(link));
    await recordShareLinkOpened(link.id);
    return c.json(body, 200);
  })
  .openapi(getFileRoute, async (c) => {
    const link = await resolveShareLink(
      c.req.valid("header")["x-share-token"],
      "portal",
    );
    await enforceRateLimits([[LINK_FILES, link.id]]);
    const file = await openPortalFile(
      await portalScope(link),
      c.req.valid("param").fileId,
    );
    if (!file) throw shareLinkUnavailable();
    return new Response(file.body as BodyInit, {
      status: 200,
      headers: {
        "Content-Type": file.contentType,
        "Content-Disposition": contentDisposition(file.name, false),
        ...(file.size ? { "Content-Length": String(file.size) } : {}),
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
      },
    });
  });

export default customerPortal;

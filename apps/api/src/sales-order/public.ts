import { roundDecimal } from "@margaya/apps";
import { and, desc, eq } from "drizzle-orm";
import type { MiddlewareHandler } from "hono";
import { openPortalFile, portalFiles } from "../customer-portal/files";
import { makerShowsPrices, makerStillMay } from "../customer-portal/scope";
import db from "../database";
import { customerTable, inventoryDocumentTable } from "../database/schema";
import {
  apiRouter,
  createRoute,
  errorResponse,
  jsonResponse,
  responseTimestamp,
  z,
} from "../openapi";
import { perIpLimit, publicResponseHeaders } from "../public-board/gate";
import { PUBLIC_LIMITS } from "../public-board/limits";
import { currencyDigits } from "../purchase-order/money";
import { contentDisposition } from "../record-file/disposition";
import { salesLineAmount } from "../sales/money";
import { SALES_ORDER_RECORD_TYPE } from "../sales/types";
import { postalLines } from "../sales-invoice/snapshot";
import { publicCompany } from "../share-link/company";
import {
  recordShareLinkOpened,
  resolveShareLink,
  type ShareLinkRow,
  shareLinkUnavailable,
} from "../share-link/service";
import { createRateLimiter, enforceRateLimits } from "../utils/rate-limit";
import { loadOrder, loadOrderLines, type OrderRow } from "./core";
import { describedLines } from "./queries";
import { billableQuantity, orderTotals, shippingStatus } from "./status";

// The page where a customer follows one order: read-only, opened by a link,
// nobody signs in. Mounted under /public-customer before the app-wide auth
// middleware.
//
// The token comes in the X-Share-Token header, never in the URL, so request
// logs, error reports and proxies don't record it. Guessing is bounded by
// the per-IP limit, which counts before the token is looked at; one link has
// limits of its own. Every field is named here one by one, so a new column
// never reaches the page by itself. Never in it: internal notes, work we do
// for it, people of ours, our ids, and no price unless the link says so.

const TAGS = ["Public customer pages"];

const LINK_READS = createRateLimiter({
  name: "order-link-read",
  windowSeconds: 60,
  max: 120,
});
const LINK_FILES = createRateLimiter({
  name: "order-link-file",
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

const publicOrderSchema = z
  .object({
    company: z.object({
      name: z.string(),
      address: z.array(z.string()),
      phone: z.string().nullable(),
      email: z.string().nullable(),
      website: z.string().nullable(),
    }),
    customerName: z.string(),
    number: z.string(),
    status: z.enum(["open", "partly_shipped", "shipped", "closed"]),
    customerPo: z.string().nullable(),
    orderDate: day,
    promisedDate: day,
    shipTo: z.array(z.string()),
    customerNotes: z.string().nullable(),
    pricesShown: z.boolean(),
    currency: price,
    currencyDigits: z.number().int(),
    subtotal: price,
    tax: price,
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
        closedShort: z.boolean().openapi({
          description: "Nothing more of it comes, though less was shipped.",
        }),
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
    files: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        type: z.enum(["image", "pdf"]),
        size: z.number(),
        sharedAt: responseTimestamp,
      }),
    ),
  })
  .openapi("PublicSalesOrder");

const refusals = {
  404: errorResponse(
    "The link is unknown, over or turned off, the order was cancelled, or the file isn't shared",
  ),
  429: errorResponse("Too many requests; see Retry-After"),
};

const getOrderRoute = createRoute({
  method: "get",
  operationId: "getPublicSalesOrder",
  path: "/order",
  tags: TAGS,
  summary: "Get an order's status by link",
  description:
    "One confirmed order with what has shipped, how, and the files shared with the customer. Prices only when the link was made to show them.",
  security: [],
  middleware: read,
  request: { headers: tokenHeader },
  responses: { 200: jsonResponse("The order", publicOrderSchema), ...refusals },
});

const getFileRoute = createRoute({
  method: "get",
  operationId: "getPublicSalesOrderFile",
  path: "/order/files/{fileId}",
  tags: TAGS,
  summary: "Download a file of an order by link",
  description:
    "An image or PDF of this order someone shared with the customer, always as a download.",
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

/** What making the link needed; its maker must still have it at each open. */
const SHARE_RIGHTS = { sales_order: ["read", "confirm"] };

/** The order behind a link; the same 404 when it is not for showing. */
async function sharedOrder(link: ShareLinkRow): Promise<OrderRow> {
  const order = await loadOrder(db, link.workspaceId, link.recordId).catch(
    () => null,
  );
  if (!order?.confirmedAt || order.status === "cancelled") {
    throw shareLinkUnavailable();
  }
  if (!(await makerStillMay(link, SHARE_RIGHTS))) throw shareLinkUnavailable();
  return order;
}

const scopeOf = (link: ShareLinkRow, order: OrderRow) => ({
  workspaceId: link.workspaceId,
  customerId: order.customerId,
  customerName: "",
  prices: link.showPrices,
  sales: true,
  service: false,
});

/** Only this order's own files, never another one's of the customer. */
async function filesOf(link: ShareLinkRow, order: OrderRow) {
  return (await portalFiles(scopeOf(link, order))).filter(
    (file) =>
      file.recordType === SALES_ORDER_RECORD_TYPE && file.recordId === order.id,
  );
}

async function orderPage(link: ShareLinkRow) {
  const order = await sharedOrder(link);
  // Prices go as soon as the link's maker may no longer see them.
  const prices = await makerShowsPrices(link);
  const lines = await loadOrderLines(db, order.id);
  const [company, described, [customer], shipments, files] = await Promise.all([
    publicCompany(db, link.workspaceId),
    describedLines(db, lines),
    db
      .select({ name: customerTable.name })
      .from(customerTable)
      .where(eq(customerTable.id, order.customerId)),
    db
      .select({
        number: inventoryDocumentTable.number,
        shippedOn: inventoryDocumentTable.postingDate,
        carrier: inventoryDocumentTable.carrier,
        trackingNumber: inventoryDocumentTable.trackingNumber,
      })
      .from(inventoryDocumentTable)
      .where(
        and(
          eq(inventoryDocumentTable.workspaceId, link.workspaceId),
          eq(inventoryDocumentTable.kind, "shipment"),
          eq(inventoryDocumentTable.status, "posted"),
          eq(inventoryDocumentTable.sourceType, SALES_ORDER_RECORD_TYPE),
          eq(inventoryDocumentTable.sourceId, order.id),
        ),
      )
      .orderBy(desc(inventoryDocumentTable.postedAt)),
    filesOf(link, order),
  ]);
  const totals = orderTotals(order, lines);
  return {
    company,
    customerName: customer?.name ?? "",
    number: order.number,
    // An approval of ours is none of the customer's business.
    status:
      order.status === "closed" ? ("closed" as const) : shippingStatus(lines),
    customerPo: order.customerPo,
    orderDate: order.orderDate,
    promisedDate: order.promisedDate,
    shipTo: postalLines(order.shipTo),
    customerNotes: order.customerNotes,
    pricesShown: prices,
    currency: prices ? order.currency : null,
    currencyDigits: prices ? currencyDigits(order.currency) : 2,
    subtotal: prices ? totals.subtotal : null,
    tax: prices ? totals.tax : null,
    total: prices ? totals.total : null,
    lines: described.map(({ line, item, unitCode }) => ({
      kind: line.kind,
      itemNumber: item?.number ?? null,
      description: line.description,
      customerPartNumber: line.customerPartNumber,
      unitCode,
      quantity: roundDecimal(line.quantity),
      shippedQuantity: roundDecimal(line.shippedQuantity),
      closedShort: line.closedShortAt !== null,
      promisedDate: line.promisedDate,
      amount: prices
        ? salesLineAmount(
            { ...line, quantity: billableQuantity(line) },
            order.currency,
          )
        : null,
    })),
    shipments,
    files: files.map((file) => ({
      id: file.id,
      name: file.fileName,
      type: file.mimeType.toLowerCase().startsWith("image/")
        ? ("image" as const)
        : ("pdf" as const),
      size: file.size,
      sharedAt: file.sharedAt,
    })),
  };
}

const router = apiRouter();
router.use("*", publicResponseHeaders());

const publicOrder = router
  .openapi(getOrderRoute, async (c) => {
    const link = await resolveShareLink(
      c.req.valid("header")["x-share-token"],
      "order_status",
    );
    await enforceRateLimits([[LINK_READS, link.id]]);
    const page = await orderPage(link);
    await recordShareLinkOpened(link.id);
    return c.json(page, 200);
  })
  .openapi(getFileRoute, async (c) => {
    const link = await resolveShareLink(
      c.req.valid("header")["x-share-token"],
      "order_status",
    );
    await enforceRateLimits([[LINK_FILES, link.id]]);
    const order = await sharedOrder(link);
    const { fileId } = c.req.valid("param");
    const own = (await filesOf(link, order)).some((file) => file.id === fileId);
    const file = own
      ? await openPortalFile(scopeOf(link, order), fileId)
      : null;
    if (!file) throw shareLinkUnavailable();
    return new Response(file.body as BodyInit, {
      status: 200,
      headers: {
        "Content-Type": file.contentType,
        "Content-Disposition": contentDisposition(file.name, false),
        ...(file.size ? { "Content-Length": String(file.size) } : {}),
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "X-Content-Type-Options": "nosniff",
      },
    });
  });

export default publicOrder;

import type { Context, Next } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
  z,
} from "../openapi";
import { requestHiddenProjectIds } from "../project/visibility";
import { loadOrder as loadPurchaseOrder } from "../purchase-order/core";
import {
  isPurchasingAppOn,
  requirePurchasingApp,
} from "../purchasing/platform";
import { isSalesAppOn, requireSalesApp } from "../sales/platform";
import { loadOrder as loadSalesOrder } from "../sales-order/core";
import { INPUT_DAY_MESSAGE, isInputDay } from "../utils/calendar-date";
import {
  acknowledgedWarningsField,
  preflightResponses,
} from "../utils/posting";
import {
  hasWorkspacePermission,
  requireWorkspacePermission,
} from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { appDisabledError } from "../workspace-app/gate";
import {
  createDropShip,
  purchaseOrderDropShips,
  receiveDropShip,
  salesOrderDropShips,
} from "./service";

// Drop shipments (tag "Drop shipments"): the sales side ("Ship from
// supplier", mounted on /sales) and the purchasing side ("Record drop
// shipment", mounted on /purchasing). Each needs both apps on. No price
// travels here: the purchase order keeps its own prices behind its rights.

const TAGS = ["Drop shipments"];
type Variables = BaseVariables & { workspaceId: string };

const id = z.string().min(1).max(64);
const decimal = z
  .string()
  .trim()
  .regex(/^\d{1,12}(\.\d{1,6})?$/, "A decimal number above zero");
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, INPUT_DAY_MESSAGE)
  .refine(isInputDay, INPUT_DAY_MESSAGE);
const text = z.string().trim().max(200).nullable().optional();
const idempotencyKey = z.string().min(8).max(200).optional();
const orderParam = z.object({ workspaceId: z.string(), orderId: z.string() });

const createBody = z
  .object({
    supplierId: id,
    lines: z
      .array(
        z.object({
          lineId: id,
          quantity: decimal.nullable().optional().openapi({
            description:
              "In the item's own unit. Left out: all that is not shipped or on another drop shipment.",
          }),
        }),
      )
      .min(1)
      .max(200),
    idempotencyKey,
  })
  .openapi("CreateDropShipInput");

const receiveBody = z
  .object({
    postingDate: day.nullable().optional(),
    reference: text.openapi({ description: "The supplier's delivery note" }),
    carrier: text,
    trackingNumber: text,
    notes: z.string().trim().max(4000).nullable().optional(),
    lines: z
      .array(z.object({ lineId: id, quantity: decimal }))
      .min(1)
      .max(500),
    acknowledgedWarnings: acknowledgedWarningsField,
    idempotencyKey,
  })
  .openapi("ReceiveDropShipInput");

const salesDropShipsSchema = z
  .object({
    lines: z.array(
      z.object({
        salesLineId: z.string(),
        orderId: z.string().nullable().openapi({
          description:
            "The purchase order. It, its number and its status are null without purchase_order:read, or when its project is hidden from you.",
        }),
        orderNumber: z.string().nullable(),
        orderStatus: z.string().nullable(),
        outstanding: z.string().openapi({
          description: "Still to ship from the supplier, in the item's unit.",
        }),
      }),
    ),
    canCreate: z.boolean(),
    canReadPurchaseOrders: z.boolean(),
  })
  .openapi("SalesOrderDropShips");

const purchaseDropShipsSchema = z
  .object({
    lines: z.array(
      z.object({
        lineId: z.string(),
        salesLineId: z.string(),
        salesOrderId: z.string().nullable(),
        salesOrderNumber: z.string().nullable().openapi({
          description: "Null without sales_order:read.",
        }),
      }),
    ),
    canReceive: z.boolean(),
  })
  .openapi("PurchaseOrderDropShips");

const json = <T extends z.ZodType>(schema: T) => ({
  required: true,
  content: { "application/json": { schema } },
});

/** The other app of the pair must be on too. */
const otherApp =
  (app: "sales" | "purchasing") => async (c: Context, next: Next) => {
    const workspaceId = c.get("workspaceId") as string;
    const on =
      app === "sales"
        ? await isSalesAppOn(workspaceId)
        : await isPurchasingAppOn(workspaceId);
    if (!on) throw appDisabledError(app);
    return next();
  };

/** 404 for a purchase order of a project the caller can't see. */
async function visiblePurchaseOrder(c: Context, next: Next) {
  const order = await loadPurchaseOrder(
    db,
    c.get("workspaceId"),
    c.req.param("orderId") ?? "",
  );
  if (
    order.projectId &&
    (await requestHiddenProjectIds(c)).includes(order.projectId)
  ) {
    throw new HTTPException(404, { message: "Purchase order not found" });
  }
  return next();
}

async function existingSalesOrder(c: Context, next: Next) {
  await loadSalesOrder(db, c.get("workspaceId"), c.req.param("orderId") ?? "");
  return next();
}

const salesRoutes = {
  list: createRoute({
    method: "get",
    operationId: "listSalesOrderDropShips",
    path: "/{workspaceId}/orders/{orderId}/drop-ships",
    tags: TAGS,
    summary: "List a sales order's drop shipments",
    description:
      "The purchase order lines that ship the order's lines straight from a supplier, with what they still have to ship. Needs sales_order:read.",
    middleware: [
      workspaceAccess.fromParam(),
      requireWorkspacePermission({ sales_order: ["read"] }),
      requireSalesApp(),
      existingSalesOrder,
    ] as const,
    request: { params: orderParam },
    responses: {
      200: jsonResponse("The drop shipments", salesDropShipsSchema),
      403: errorResponse("Missing sales_order:read, or the Sales app is off"),
      404: errorResponse("Sales order not found"),
    },
  }),
  create: createRoute({
    method: "post",
    operationId: "createSalesOrderDropShip",
    path: "/{workspaceId}/orders/{orderId}/drop-ship",
    tags: TAGS,
    summary: "Ship lines from a supplier",
    description:
      "Drafts a purchase order to the supplier for the lines chosen, shipping to the order's ship-to address. Receiving it ships the lines. Batch and serial items ship from stock. Needs sales_order:update and purchase_order:create, with Sales and Purchasing on.",
    middleware: [
      workspaceAccess.fromParam(),
      requireWorkspacePermission({
        sales_order: ["update"],
        purchase_order: ["create"],
      }),
      requireSalesApp(),
      otherApp("purchasing"),
    ] as const,
    request: { params: orderParam, body: json(createBody) },
    responses: {
      200: jsonResponse(
        "The purchase order",
        z
          .object({ purchaseOrderId: z.string(), number: z.string() })
          .openapi("DropShipCreated"),
      ),
      400: errorResponse("An invalid field or line"),
      403: errorResponse(
        "Missing sales_order:update or purchase_order:create, or an app is off",
      ),
      404: errorResponse("Sales order or line not found"),
      409: errorResponse("The order's status doesn't allow shipping"),
      422: errorResponse("More than is left to ship, or an inactive supplier"),
    },
  }),
};

const purchaseRoutes = {
  list: createRoute({
    method: "get",
    operationId: "listPurchaseOrderDropShips",
    path: "/{workspaceId}/orders/{orderId}/drop-ships",
    tags: TAGS,
    summary: "List a purchase order's drop-ship lines",
    description:
      "Which lines the supplier ships straight to a customer, and the sales order of each. Needs purchase_order:read.",
    middleware: [
      workspaceAccess.fromParam(),
      requireWorkspacePermission({ purchase_order: ["read"] }),
      requirePurchasingApp(),
      visiblePurchaseOrder,
    ] as const,
    request: { params: orderParam },
    responses: {
      200: jsonResponse("The drop-ship lines", purchaseDropShipsSchema),
      403: errorResponse(
        "Missing purchase_order:read, or the Purchasing app is off",
      ),
      404: errorResponse("Purchase order not found"),
    },
  }),
  receive: createRoute({
    method: "post",
    operationId: "receivePurchaseOrderDropShip",
    path: "/{workspaceId}/orders/{orderId}/drop-ship/receive",
    tags: TAGS,
    summary: "Record a drop shipment",
    description:
      "The supplier shipped to the customer: books the purchase order's receipt and the sales order's shipment in one step, linked to each other. No stock moves through your bins. Voiding either document voids both. Quantities in the purchase unit. Needs purchase_order:receive and sales_order:confirm, with Sales and Purchasing on.",
    middleware: [
      workspaceAccess.fromParam(),
      requireWorkspacePermission({
        purchase_order: ["receive"],
        sales_order: ["confirm"],
      }),
      requirePurchasingApp(),
      otherApp("sales"),
      visiblePurchaseOrder,
    ] as const,
    request: { params: orderParam, body: json(receiveBody) },
    responses: {
      200: jsonResponse(
        "The receipt and the shipment",
        z
          .object({
            receipt: z.object({ documentId: z.string(), number: z.string() }),
            shipments: z.array(
              z.object({ documentId: z.string(), number: z.string() }),
            ),
          })
          .openapi("DropShipReceived"),
      ),
      400: errorResponse(
        "An invalid field, or a line that is not drop-shipped",
      ),
      403: errorResponse(
        "Missing purchase_order:receive or sales_order:confirm, or an app is off",
      ),
      404: errorResponse("Purchase order or line not found"),
      ...preflightResponses,
    },
  }),
};

const callOf = (c: Context, orderId: string) => ({
  workspaceId: c.get("workspaceId") as string,
  userId: c.get("userId") as string,
  orderId,
});

export const dropShipSalesRoutes = apiRouter<Variables>()
  .openapi(salesRoutes.list, async (c) => {
    const { workspaceId, orderId } = c.req.valid("param");
    const [rows, canCreate, readPurchases, purchasingOn, hidden] =
      await Promise.all([
        salesOrderDropShips(workspaceId, orderId),
        hasWorkspacePermission(c, {
          sales_order: ["update"],
          purchase_order: ["create"],
        }),
        hasWorkspacePermission(c, { purchase_order: ["read"] }),
        isPurchasingAppOn(workspaceId),
        requestHiddenProjectIds(c),
      ]);
    const canReadPurchaseOrders = readPurchases && purchasingOn;
    return c.json(
      {
        lines: rows.map((row) => {
          const named =
            canReadPurchaseOrders &&
            !(row.projectId && hidden.includes(row.projectId));
          return {
            salesLineId: row.salesLineId,
            orderId: named ? row.orderId : null,
            orderNumber: named ? row.orderNumber : null,
            orderStatus: named ? row.orderStatus : null,
            outstanding: row.outstanding,
          };
        }),
        canCreate: canCreate && purchasingOn,
        canReadPurchaseOrders,
      },
      200,
    );
  })
  .openapi(salesRoutes.create, async (c) => {
    const { orderId } = c.req.valid("param");
    return c.json(
      await createDropShip({ ...callOf(c, orderId), ...c.req.valid("json") }),
      200,
    );
  });

export const dropShipPurchaseRoutes = apiRouter<Variables>()
  .openapi(purchaseRoutes.list, async (c) => {
    const { workspaceId, orderId } = c.req.valid("param");
    const [rows, readSales, canReceive, salesOn] = await Promise.all([
      purchaseOrderDropShips(workspaceId, orderId),
      hasWorkspacePermission(c, { sales_order: ["read"] }),
      hasWorkspacePermission(c, {
        purchase_order: ["receive"],
        sales_order: ["confirm"],
      }),
      isSalesAppOn(workspaceId),
    ]);
    const named = readSales && salesOn;
    return c.json(
      {
        lines: rows.map((row) => ({
          lineId: row.lineId,
          salesLineId: row.salesLineId,
          salesOrderId: named ? row.salesOrderId : null,
          salesOrderNumber: named ? row.salesOrderNumber : null,
        })),
        canReceive: canReceive && salesOn,
      },
      200,
    );
  })
  .openapi(purchaseRoutes.receive, async (c) => {
    const { orderId } = c.req.valid("param");
    return c.json(
      await receiveDropShip({ ...callOf(c, orderId), ...c.req.valid("json") }),
      200,
    );
  });

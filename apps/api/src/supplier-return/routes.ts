import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { SUPPLIER_RETURN_STATUSES } from "../database/schema";
import { isInventoryAppOn } from "../inventory/platform";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
  nullableResponseTimestamp,
  responseTimestamp,
  z,
} from "../openapi";
import { requestHiddenProjectIds } from "../project/visibility";
import { loadOrder } from "../purchase-order/core";
import { maySeePrices, requirePurchasingApp } from "../purchasing/platform";
import { runWrite } from "../rfq/run";
import {
  acknowledgedWarningsField,
  preflightResponses,
} from "../utils/posting";
import {
  hasWorkspacePermission,
  requireWorkspacePermission,
} from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import "./records";
import { INPUT_DAY_MESSAGE, isInputDay } from "../utils/calendar-date";
import {
  cancelReturn,
  createReturn,
  getReturn,
  listReturnable,
  listReturns,
  orderReplacement,
  reopenReturn,
  setReturnLines,
  shipReturn,
  updateReturn,
} from "./service";
import {
  MAX_RETURN_LINES,
  MAX_RETURN_NOTES,
  MAX_RETURN_TEXT,
  SUPPLIER_RETURN_NOT_FOUND,
} from "./types";

// Supplier returns (tag "Supplier returns"), mounted on /purchasing with the
// purchase orders. Reading needs purchase_order:read; making and changing a
// return purchase_order:update; shipping it purchase_order:receive, and
// stock:move while the Inventory app is on; ordering it again
// purchase_order:create. A return of an order in a hidden project answers
// 404. The only money is the restocking fee, null without price rights.

const TAGS = ["Supplier returns"];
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
const text = z.string().trim().max(MAX_RETURN_TEXT).nullable().optional();
const workspaceParam = z.object({ workspaceId: z.string() });
const returnParam = z.object({ workspaceId: z.string(), returnId: id });
const orderParam = z.object({ workspaceId: z.string(), orderId: id });

const lineInput = z
  .object({
    receiptLineId: id.nullable().optional().openapi({
      description:
        "A posted receipt line of a purchase order: its item, bin and lots follow",
    }),
    itemId: id.nullable().optional().openapi({
      description:
        "For goods not traced to a receipt (not batch or serial items)",
    }),
    quantity: decimal.openapi({ description: "In the item's own unit" }),
    binId: id.nullable().optional().openapi({
      description: "Where it leaves from; left out: the receipt's bin",
    }),
    reason: z.string().trim().min(1).max(MAX_RETURN_TEXT),
  })
  .refine((line) => Boolean(line.receiptLineId) !== Boolean(line.itemId), {
    message: "a receipt line or an item",
  });

const fields = {
  reason: text,
  supplierRma: text.openapi({
    description: "The supplier's return authorisation number",
  }),
  qualityIssueId: id.nullable().optional().openapi({ description: "The NCR" }),
  supplierCarId: id.nullable().optional().openapi({ description: "The SCAR" }),
  notes: z.string().trim().max(MAX_RETURN_NOTES).nullable().optional(),
  carrier: text,
  trackingNumber: text,
  restockingFee: z
    .string()
    .trim()
    .regex(/^\d{1,14}(\.\d{1,4})?$/, "A decimal number")
    .nullable()
    .optional()
    .openapi({
      description:
        "What the supplier keeps, in the return's currency. Changes on a shipped return too.",
    }),
};

const createBody = z
  .object({
    supplierId: id.nullable().optional(),
    purchaseOrderId: id.nullable().optional(),
    siteId: id.nullable().optional().openapi({
      description: "Left out: the receipt's site, else the order's",
    }),
    ...fields,
    lines: z.array(lineInput).max(MAX_RETURN_LINES),
  })
  .openapi("CreateSupplierReturn");
const updateBody = z.object(fields).openapi("UpdateSupplierReturn");
const linesBody = z
  .object({ lines: z.array(lineInput).max(MAX_RETURN_LINES) })
  .openapi("SupplierReturnLines");
const shipBody = z
  .object({
    postingDate: day.nullable().optional(),
    acknowledgedWarnings: acknowledgedWarningsField,
    idempotencyKey: z.string().min(8).max(200).optional(),
  })
  .openapi("ShipSupplierReturn");
const listQuery = z.object({
  status: z.enum(SUPPLIER_RETURN_STATUSES).optional(),
  supplierId: id.optional(),
  purchaseOrderId: id.optional(),
  q: z.string().trim().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});

const statusSchema = z.enum(SUPPLIER_RETURN_STATUSES);
const summarySchema = z.object({
  id: z.string(),
  number: z.string(),
  status: statusSchema,
  supplierId: z.string(),
  supplierName: z.string(),
  purchaseOrderId: z.string().nullable(),
  purchaseOrderNumber: z.string().nullable(),
  reason: z.string().nullable(),
  supplierRma: z.string().nullable(),
  lineCount: z.number().int(),
  shippedAt: nullableResponseTimestamp,
  createdAt: responseTimestamp,
});
const listSchema = z
  .object({ returns: z.array(summarySchema), hasMore: z.boolean() })
  .openapi("SupplierReturnList");
const link = z.object({ id: z.string(), number: z.string() }).nullable();
const returnSchema = z
  .object({
    id: z.string(),
    number: z.string(),
    status: statusSchema,
    supplierId: z.string(),
    supplierName: z.string(),
    purchaseOrderId: z.string().nullable(),
    purchaseOrderNumber: z.string().nullable(),
    siteId: z.string(),
    siteName: z.string(),
    reason: z.string().nullable(),
    supplierRma: z.string().nullable(),
    notes: z.string().nullable(),
    carrier: z.string().nullable(),
    trackingNumber: z.string().nullable(),
    currency: z.string().openapi({
      description: "The order's currency, else the supplier's.",
    }),
    restockingFee: z.string().nullable().openapi({
      description:
        "Null without purchase_order:update or cost:read, or when there is none.",
    }),
    replacementOrder: link.openapi({
      description: "The order that buys the goods again.",
    }),
    ncr: link,
    scar: z
      .object({ id: z.string(), number: z.string(), issueId: z.string() })
      .nullable()
      .openapi({ description: "The SCAR, with the NCR it was raised from" }),
    document: z
      .object({ id: z.string(), number: z.string(), status: z.string() })
      .nullable()
      .openapi({ description: "The posted shipment" }),
    shippedAt: nullableResponseTimestamp,
    cancelledAt: nullableResponseTimestamp,
    createdAt: responseTimestamp,
    lines: z.array(
      z.object({
        id: z.string(),
        receiptLineId: z.string().nullable(),
        receiptNumber: z.string().nullable(),
        itemId: z.string(),
        itemNumber: z.string(),
        itemName: z.string(),
        unitCode: z.string().nullable(),
        quantity: z.string(),
        binId: z.string().nullable(),
        binCode: z.string().nullable(),
        lotCount: z.number().int(),
        reason: z.string(),
      }),
    ),
  })
  .openapi("SupplierReturn");
const returnableSchema = z
  .object({
    lines: z.array(
      z.object({
        receiptLineId: z.string(),
        documentId: z.string(),
        documentNumber: z.string(),
        postingDate: z.string().nullable(),
        siteId: z.string().nullable(),
        itemId: z.string(),
        itemNumber: z.string(),
        itemName: z.string(),
        unitCode: z.string().nullable(),
        binId: z.string().nullable(),
        binCode: z.string().nullable(),
        received: z.string(),
        returnable: z.string(),
        qualityIssueId: z.string().nullable(),
      }),
    ),
  })
  .openapi("ReturnableReceiptLines");
const shippedSchema = z
  .object({ documentId: z.string(), number: z.string() })
  .openapi("SupplierReturnShipment");

const READ = { purchase_order: ["read"] };
const WRITE = { purchase_order: ["update"] };
const SHIP = { purchase_order: ["receive"] };
const CREATE = { purchase_order: ["create"] };
const access = (permission: Record<string, string[]>) => [
  workspaceAccess.fromParam(),
  requireWorkspacePermission(permission),
  requirePurchasingApp(),
];
const json = <Schema>(schema: Schema) => ({
  required: true,
  content: { "application/json": { schema } },
});
const denied = (right: string) =>
  errorResponse(`Missing ${right}, or the Purchasing app is off`);
const gone = errorResponse(SUPPLIER_RETURN_NOT_FOUND);
const invalid = errorResponse("An invalid field");
const notNow = errorResponse("The return's status doesn't allow this now");
const tooMuch = errorResponse("More than the receipt line has left to return");
const one = jsonResponse("The return", returnSchema);

const listRoute = createRoute({
  method: "get",
  operationId: "listSupplierReturns",
  path: "/{workspaceId}/returns",
  tags: TAGS,
  summary: "List supplier returns",
  description: "Newest first. Needs purchase_order:read.",
  middleware: access(READ),
  request: { params: workspaceParam, query: listQuery },
  responses: {
    200: jsonResponse("The returns", listSchema),
    403: denied("purchase_order:read"),
  },
});

const createReturnRoute = createRoute({
  method: "post",
  operationId: "createSupplierReturn",
  path: "/{workspaceId}/returns",
  tags: TAGS,
  summary: "Start a supplier return",
  description:
    "A draft return to a supplier, from a purchase order's receipt lines or typed in. A receipt line gives back at most what it received less other returns that are not cancelled (422). Needs purchase_order:update.",
  middleware: access(WRITE),
  request: { params: workspaceParam, body: json(createBody) },
  responses: {
    201: one,
    400: invalid,
    403: denied("purchase_order:update"),
    404: errorResponse("The supplier, order, receipt line, site, NCR or SCAR"),
    422: tooMuch,
  },
});

const returnableRoute = createRoute({
  method: "get",
  operationId: "listReturnableReceiptLines",
  path: "/{workspaceId}/orders/{orderId}/returnable",
  tags: TAGS,
  summary: "What of an order can go back",
  description:
    "The order's posted receipt lines, with what each received and what may still go back. Needs purchase_order:read.",
  middleware: access(READ),
  request: { params: orderParam },
  responses: {
    200: jsonResponse("The receipt lines", returnableSchema),
    403: denied("purchase_order:read"),
    404: errorResponse("Order not found"),
  },
});

const getReturnRoute = createRoute({
  method: "get",
  operationId: "getSupplierReturn",
  path: "/{workspaceId}/returns/{returnId}",
  tags: TAGS,
  summary: "Get a supplier return",
  description: "With its lines. Needs purchase_order:read.",
  middleware: access(READ),
  request: { params: returnParam },
  responses: { 200: one, 403: denied("purchase_order:read"), 404: gone },
});

const updateReturnRoute = createRoute({
  method: "patch",
  operationId: "updateSupplierReturn",
  path: "/{workspaceId}/returns/{returnId}",
  tags: TAGS,
  summary: "Change a draft supplier return",
  description: "Needs purchase_order:update.",
  middleware: access(WRITE),
  request: { params: returnParam, body: json(updateBody) },
  responses: {
    200: one,
    400: invalid,
    403: denied("purchase_order:update"),
    404: gone,
    409: notNow,
  },
});

const linesRoute = createRoute({
  method: "put",
  operationId: "setSupplierReturnLines",
  path: "/{workspaceId}/returns/{returnId}/lines",
  tags: TAGS,
  summary: "Set a draft supplier return's lines",
  description:
    "Replaces every line. Each receipt line is checked against what is left (422). Needs purchase_order:update.",
  middleware: access(WRITE),
  request: { params: returnParam, body: json(linesBody) },
  responses: {
    200: one,
    400: invalid,
    403: denied("purchase_order:update"),
    404: gone,
    409: notNow,
    422: tooMuch,
  },
});

const shipRoute = createRoute({
  method: "post",
  operationId: "shipSupplierReturn",
  path: "/{workspaceId}/returns/{returnId}/ship",
  tags: TAGS,
  summary: "Ship a supplier return",
  description:
    "Posts one shipment through Inventory with every line, so the goods leave stock; goods held for inspection may leave this way. Voiding that shipment in Inventory puts the return back to draft. Needs purchase_order:receive, and stock:move while the Inventory app is on.",
  middleware: access(SHIP),
  request: { params: returnParam, body: json(shipBody) },
  responses: {
    200: jsonResponse("The shipment", shippedSchema),
    400: invalid,
    403: denied("purchase_order:receive or stock:move"),
    404: gone,
    ...preflightResponses,
  },
});

const cancelRoute = createRoute({
  method: "post",
  operationId: "cancelSupplierReturn",
  path: "/{workspaceId}/returns/{returnId}/cancel",
  tags: TAGS,
  summary: "Cancel a draft supplier return",
  description:
    "Its lines stop holding their receipt lines. Needs purchase_order:update.",
  middleware: access(WRITE),
  request: { params: returnParam },
  responses: {
    200: one,
    403: denied("purchase_order:update"),
    404: gone,
    409: notNow,
  },
});

const reopenRoute = createRoute({
  method: "post",
  operationId: "reopenSupplierReturn",
  path: "/{workspaceId}/returns/{returnId}/reopen",
  tags: TAGS,
  summary: "Reopen a cancelled supplier return",
  description: "Back to draft. Needs purchase_order:update.",
  middleware: access(WRITE),
  request: { params: returnParam },
  responses: {
    200: one,
    403: denied("purchase_order:update"),
    404: gone,
    409: notNow,
  },
});

const replacementRoute = createRoute({
  method: "post",
  operationId: "orderSupplierReturnReplacement",
  path: "/{workspaceId}/returns/{returnId}/replacement",
  tags: TAGS,
  summary: "Order a shipped return's goods again",
  description:
    "Makes a draft purchase order for the same supplier with the returned lines, at the prices of the order they came from, to the site they left. One per return. Needs purchase_order:create.",
  middleware: access(CREATE),
  request: { params: returnParam },
  responses: {
    200: jsonResponse(
      "The new order",
      z
        .object({ id: z.string(), number: z.string() })
        .openapi("SupplierReturnReplacement"),
    ),
    403: denied("purchase_order:create"),
    404: gone,
    409: notNow,
    422: preflightResponses[422],
  },
});

const actor = (c: Context<{ Variables: Variables }>) => ({
  workspaceId: c.get("workspaceId"),
  userId: c.get("userId") as string,
});

async function answer(c: Context<{ Variables: Variables }>, returnId: string) {
  return getReturn(
    c.get("workspaceId"),
    returnId,
    await requestHiddenProjectIds(c),
    await maySeePrices(c),
  );
}

/** 404 for an order that is missing or in a hidden project. */
async function assertVisibleOrder(
  c: Context<{ Variables: Variables }>,
  orderId: string,
) {
  const order = await loadOrder(db, c.get("workspaceId"), orderId);
  if (
    order.projectId &&
    (await requestHiddenProjectIds(c)).includes(order.projectId)
  ) {
    throw new HTTPException(404, { message: "Order not found" });
  }
}

/** 404 before any write to a return of an order the caller can't see. */
async function assertVisible(
  c: Context<{ Variables: Variables }>,
  returnId: string,
) {
  await answer(c, returnId);
}

const supplierReturnRoutes = apiRouter<Variables>()
  .openapi(listRoute, async (c) =>
    c.json(
      await listReturns(
        c.get("workspaceId"),
        c.req.valid("query"),
        await requestHiddenProjectIds(c),
      ),
      200,
    ),
  )
  .openapi(createReturnRoute, async (c) => {
    const body = c.req.valid("json");
    if (body.purchaseOrderId) {
      await assertVisibleOrder(c, body.purchaseOrderId);
    }
    const row = await runWrite("Starting a supplier return", (context) =>
      createReturn(context, { ...actor(c), ...body }),
    );
    return c.json(await answer(c, row.id), 201);
  })
  .openapi(returnableRoute, async (c) => {
    const { workspaceId, orderId } = c.req.valid("param");
    await assertVisibleOrder(c, orderId);
    return c.json({ lines: await listReturnable(workspaceId, orderId) }, 200);
  })
  .openapi(getReturnRoute, async (c) =>
    c.json(await answer(c, c.req.valid("param").returnId), 200),
  )
  .openapi(updateReturnRoute, async (c) => {
    const { returnId } = c.req.valid("param");
    await assertVisible(c, returnId);
    await runWrite("Changing a supplier return", (context) =>
      updateReturn(context, {
        ...actor(c),
        returnId,
        patch: c.req.valid("json"),
      }),
    );
    return c.json(await answer(c, returnId), 200);
  })
  .openapi(linesRoute, async (c) => {
    const { returnId } = c.req.valid("param");
    await assertVisible(c, returnId);
    await runWrite("Setting a supplier return's lines", (context) =>
      setReturnLines(context, {
        ...actor(c),
        returnId,
        lines: c.req.valid("json").lines,
      }),
    );
    return c.json(await answer(c, returnId), 200);
  })
  .openapi(shipRoute, async (c) => {
    const { workspaceId, returnId } = c.req.valid("param");
    await assertVisible(c, returnId);
    const postStock = await isInventoryAppOn(workspaceId);
    if (postStock && !(await hasWorkspacePermission(c, { stock: ["move"] }))) {
      throw new HTTPException(403, {
        message: "Shipping a return moves stock here, which needs stock:move",
      });
    }
    const body = c.req.valid("json");
    const shipped = await shipReturn({
      ...actor(c),
      returnId,
      postStock,
      postingDate: body.postingDate,
      acknowledgedWarnings: body.acknowledgedWarnings,
      idempotencyKey: body.idempotencyKey,
    });
    return c.json(shipped, 200);
  })
  .openapi(cancelRoute, async (c) => {
    const { returnId } = c.req.valid("param");
    await assertVisible(c, returnId);
    await runWrite("Cancelling a supplier return", (context) =>
      cancelReturn(context, { ...actor(c), returnId }),
    );
    return c.json(await answer(c, returnId), 200);
  })
  .openapi(reopenRoute, async (c) => {
    const { returnId } = c.req.valid("param");
    await assertVisible(c, returnId);
    await runWrite("Reopening a supplier return", (context) =>
      reopenReturn(context, { ...actor(c), returnId }),
    );
    return c.json(await answer(c, returnId), 200);
  })
  .openapi(replacementRoute, async (c) => {
    const { returnId } = c.req.valid("param");
    await assertVisible(c, returnId);
    const order = await runWrite("Ordering a return again", (context) =>
      orderReplacement(context, { ...actor(c), returnId }),
    );
    return c.json(order, 200);
  });

export default supplierReturnRoutes;

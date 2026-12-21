import { eq } from "drizzle-orm";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { workOrderTable } from "../database/schema";
import {
  apiRouter,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { preflightResponses } from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import {
  clearFormula,
  deleteFormulaOutput,
  formulaView,
  orderOutputs,
  receiveOrderOutput,
  saveFormulaOutput,
  setFormula,
} from "./process";
import { formulaSchema, orderOutputListSchema } from "./response";
import {
  conflict,
  denied,
  invalid,
  itemGone,
  json,
  onItem,
  onWorkOrder,
  unprocessable,
  type Variables,
} from "./route-kit";
import {
  formulaBody,
  formulaOutputBody,
  formulaOutputParam,
  formulaQuery,
  itemParam,
  orderOutputParam,
  orderParam,
  receiveOutputBody,
} from "./schema";

// Process manufacturing (tag "Process manufacturing"): a made item as a
// formula with a batch size, its ingredients scaled, and its co-products and
// by-products; a work order of it gives them, received on their own. The
// formula needs item_method:read / update (Items app); the order's outputs
// work_order:read, receiving work_order:complete (Production app).

const TAGS = ["Process manufacturing"];
const userOf = (c: Context) => c.get("userId") as string;
const METHOD_READ = { item: ["read"], item_method: ["read"] };
const METHOD_WRITE = { item: ["read"], item_method: ["read", "update"] };
const ORDER_GONE = errorResponse(
  "Unknown work order, or one in a project you can't see",
);
const writeErrors = {
  400: invalid,
  403: denied("item_method:update"),
  404: itemGone,
  409: conflict,
  422: unprocessable,
};

const formulaRoute = createRoute({
  method: "get",
  operationId: "getItemFormula",
  path: "/item/{itemId}/formula",
  tags: TAGS,
  summary: "Get an item's formula",
  description:
    "The batch size, the ingredients of the active method per batch and for the quantity asked, and the co-products and by-products. formula is null for an item without one. Needs item_method:read.",
  middleware: onItem(METHOD_READ),
  request: { params: itemParam, query: formulaQuery },
  responses: {
    200: jsonResponse("The formula", formulaSchema),
    400: invalid,
    403: denied("item_method:read"),
    404: itemGone,
  },
});

const setFormulaRoute = createRoute({
  method: "put",
  operationId: "setItemFormula",
  path: "/item/{itemId}/formula",
  tags: TAGS,
  summary: "Make an item a formula, or change its batch size",
  description:
    "Only a made item. Its method lines stay per one unit; the batch size scales them on screen and copies outputs onto work orders. Needs item_method:update.",
  middleware: onItem(METHOD_WRITE),
  request: { params: itemParam, body: json(formulaBody) },
  responses: {
    200: jsonResponse("The formula", formulaSchema),
    ...writeErrors,
  },
});

const clearFormulaRoute = createRoute({
  method: "delete",
  operationId: "clearItemFormula",
  path: "/item/{itemId}/formula",
  tags: TAGS,
  summary: "Stop treating an item as a formula",
  description:
    "Its batch size and outputs go; work orders keep theirs. Needs item_method:update.",
  middleware: onItem(METHOD_WRITE),
  request: { params: itemParam },
  responses: {
    200: jsonResponse("The formula", formulaSchema),
    ...writeErrors,
  },
});

const saveOutputRoute = createRoute({
  method: "put",
  operationId: "saveFormulaOutput",
  path: "/item/{itemId}/formula/outputs",
  tags: TAGS,
  summary: "Add or change a co-product or by-product",
  description:
    "Per batch, in the output item's unit; the same item again changes it. Needs item_method:update.",
  middleware: onItem(METHOD_WRITE),
  request: { params: itemParam, body: json(formulaOutputBody) },
  responses: {
    200: jsonResponse("The formula", formulaSchema),
    ...writeErrors,
  },
});

const deleteOutputRoute = createRoute({
  method: "delete",
  operationId: "deleteFormulaOutput",
  path: "/item/{itemId}/formula/outputs/{outputId}",
  tags: TAGS,
  summary: "Remove a co-product or by-product",
  description: "Needs item_method:update.",
  middleware: onItem(METHOD_WRITE),
  request: { params: formulaOutputParam },
  responses: {
    200: jsonResponse("The formula", formulaSchema),
    ...writeErrors,
  },
});

const orderOutputsRoute = createRoute({
  method: "get",
  operationId: "listWorkOrderOutputs",
  path: "/{workspaceId}/orders/{orderId}/outputs",
  tags: TAGS,
  summary: "List a work order's co-products and by-products",
  description:
    "Per piece, planned for the order, expected for the pieces finished so far, and received. Empty for an order of an item without a formula. Needs work_order:read.",
  middleware: onWorkOrder({ work_order: ["read"] }),
  request: { params: orderParam },
  responses: {
    200: jsonResponse("The outputs", orderOutputListSchema),
    403: denied("work_order:read", "Production"),
    404: ORDER_GONE,
  },
});

const receiveOutputRoute = createRoute({
  method: "post",
  operationId: "receiveWorkOrderByProduct",
  path: "/{workspaceId}/orders/{orderId}/outputs/{outputId}/receive",
  tags: TAGS,
  summary: "Receive a co-product or by-product",
  description:
    "Takes it into stock on a receipt of the order (or only counts it, when the order doesn't post stock). Voiding the receipt takes it back. Batch and serial tracked items are received from Inventory. Needs work_order:complete.",
  middleware: onWorkOrder({ work_order: ["complete"] }),
  request: { params: orderOutputParam, body: json(receiveOutputBody) },
  responses: {
    200: jsonResponse("The outputs", orderOutputListSchema),
    400: invalid,
    403: denied("work_order:complete", "Production"),
    404: ORDER_GONE,
    ...preflightResponses,
  },
});

async function outputsOfOrder(orderId: string) {
  const [order] = await db
    .select({
      id: workOrderTable.id,
      quantity: workOrderTable.quantity,
      completedQuantity: workOrderTable.completedQuantity,
    })
    .from(workOrderTable)
    .where(eq(workOrderTable.id, orderId))
    .limit(1);
  if (!order) throw new HTTPException(404, { message: "Work order not found" });
  return orderOutputs(db, order);
}

const processRoutes = apiRouter<Variables>()
  .openapi(formulaRoute, async (c) =>
    c.json(
      await formulaView(c.get("item"), c.req.valid("query").quantity),
      200,
    ),
  )
  .openapi(setFormulaRoute, async (c) => {
    await setFormula(c.get("item"), userOf(c), c.req.valid("json").batchSize);
    return c.json(await formulaView(c.get("item")), 200);
  })
  .openapi(clearFormulaRoute, async (c) => {
    await clearFormula(c.get("item"), userOf(c));
    return c.json(await formulaView(c.get("item")), 200);
  })
  .openapi(saveOutputRoute, async (c) => {
    await saveFormulaOutput(c.get("item"), userOf(c), c.req.valid("json"));
    return c.json(await formulaView(c.get("item")), 200);
  })
  .openapi(deleteOutputRoute, async (c) => {
    await deleteFormulaOutput(
      c.get("item"),
      userOf(c),
      c.req.valid("param").outputId,
    );
    return c.json(await formulaView(c.get("item")), 200);
  })
  .openapi(orderOutputsRoute, async (c) =>
    c.json(await outputsOfOrder(c.req.valid("param").orderId), 200),
  )
  .openapi(receiveOutputRoute, async (c) => {
    const { workspaceId, orderId, outputId } = c.req.valid("param");
    const body = c.req.valid("json");
    await receiveOrderOutput({
      workspaceId,
      orderId,
      outputId,
      userId: userOf(c),
      quantity: body.quantity,
      binId: body.binId ?? null,
      postingDate: body.postingDate ?? (await workspaceToday(workspaceId)),
      acknowledgedWarnings: body.acknowledgedWarnings,
    });
    return c.json(await outputsOfOrder(orderId), 200);
  });

export default processRoutes;

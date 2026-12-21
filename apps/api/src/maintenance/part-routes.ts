import type { Context } from "hono";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
  z,
} from "../openapi";
import { requestHiddenProjectIds } from "../project/visibility";
import {
  acknowledgedWarningsField,
  preflightResponses,
} from "../utils/posting";
import {
  requireWorkspacePermission,
  workspacePermissionChecker,
} from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { recordAccess } from "./access";
import { loadOrderAccess, ORDER_NOT_FOUND, type OrderRow } from "./orders";
import { loadPlan, PLAN_NOT_FOUND, type PlanRow } from "./plans";
import { requireWorkspaceApp } from "./platform";
import {
  addPart,
  issuePart,
  listParts,
  MAX_PART_NOTE,
  PART_NOT_FOUND,
  type PartOwner,
  removePart,
  reservedForItem,
  returnPart,
  updatePart,
} from "./spare-parts";
import { MAINTENANCE_APP_KEY } from "./types";
import "./part-subscribers";

// Spare parts on maintenance plans and orders (tag "Maintenance: parts").
// Reading needs maintenance:read; changing the list maintenance:update;
// issuing and bringing back also stock:move, with the Inventory app on.
// Orders and plans in projects the caller can't see answer 404. The value
// of issued parts shows only with cost:read.

const TAGS = ["Maintenance: parts"];
const app = requireWorkspaceApp(MAINTENANCE_APP_KEY);
const APP_OFF = "The Maintenance app is off in this workspace";

type Variables = BaseVariables & {
  workspaceId: string;
  projectId?: string;
  order: OrderRow & { projectId: string };
  plan: PlanRow;
};

const orderAccess = recordAccess("order", loadOrderAccess, ORDER_NOT_FOUND);
const planAccess = recordAccess("plan", loadPlan, PLAN_NOT_FOUND);

const id = z.string().min(1).max(64);
const decimal = z
  .string()
  .trim()
  .regex(/^\d{1,12}(\.\d{1,6})?$/, "A decimal number above zero")
  .openapi({ description: "A decimal number as text, for example 2.5." });
const idempotencyKey = z.string().min(8).max(200).optional().openapi({
  description:
    "A key of your own per submission: sending the same one again does nothing new and answers with the first result.",
});
const lots = z
  .array(z.object({ lotId: id, quantity: decimal }))
  .max(200)
  .optional()
  .openapi({
    description: "Batches or serial numbers, adding up to the quantity.",
  });

const idParam = z.object({ id: z.string() });
const partParam = idParam.extend({ partId: z.string() });
const itemParam = z.object({ workspaceId: z.string(), itemId: z.string() });

const addBody = z
  .object({
    itemId: id,
    quantity: decimal.openapi({ description: "In the item's own unit." }),
    siteId: id.nullable().optional().openapi({
      description: "The site it usually comes from.",
    }),
    binId: id.nullable().optional(),
    note: z.string().max(MAX_PART_NOTE).nullable().optional(),
  })
  .openapi("AddMaintenancePartInput");

const updateBody = z
  .object({
    quantity: decimal.optional(),
    siteId: id.nullable().optional(),
    binId: id.nullable().optional(),
    note: z.string().max(MAX_PART_NOTE).nullable().optional(),
  })
  .openapi("UpdateMaintenancePartInput");

const issueBody = z
  .object({
    quantity: decimal.optional().openapi({
      description: "Left out: all that is still reserved.",
    }),
    siteId: id.nullable().optional().openapi({
      description: "Left out: the part's site, else the only one.",
    }),
    binId: id.nullable().optional(),
    lots,
    acknowledgedWarnings: acknowledgedWarningsField,
    idempotencyKey,
  })
  .openapi("IssueMaintenancePartInput");

const returnBody = z
  .object({
    quantity: decimal.optional().openapi({
      description: "Left out: all that was issued.",
    }),
    binId: id.nullable().optional(),
    lots,
    acknowledgedWarnings: acknowledgedWarningsField,
    idempotencyKey,
  })
  .openapi("ReturnMaintenancePartInput");

const partSchema = z
  .object({
    id: z.string(),
    item: z.object({
      id: z.string(),
      number: z.string(),
      revision: z.string(),
      name: z.string(),
      unitCode: z.string(),
      unitDecimals: z.number().int(),
      tracking: z.enum(["none", "quantity", "batch", "serial"]),
    }),
    quantity: z.string(),
    issuedQuantity: z.string().openapi({
      description: "Taken out of stock for the order, less what came back.",
    }),
    issuedLots: z
      .array(
        z.object({ id: z.string(), number: z.string(), quantity: z.string() }),
      )
      .openapi({
        description:
          "The batches or serial numbers the order has from stock. Name them when only some come back.",
      }),
    reservedQuantity: z.string().openapi({
      description:
        "Still to be issued while the order is open; 0 on plans and closed orders.",
    }),
    site: z.object({ id: z.string(), name: z.string() }).nullable(),
    bin: z.object({ id: z.string(), name: z.string() }).nullable(),
    note: z.string().nullable(),
    stocked: z.boolean().openapi({
      description: "Kept in stock, so it can be issued.",
    }),
    unitCost: z.string().nullable().openapi({
      description: "The item's cost now; null without cost:read.",
    }),
  })
  .openapi("MaintenancePart");

const partListSchema = z
  .object({
    parts: z.array(partSchema),
    documents: z.array(
      z.object({
        id: z.string(),
        number: z.string(),
        status: z.string(),
        postedAt: z.string().nullable(),
      }),
    ),
    issuedValue: z.string().nullable().openapi({
      description:
        "What the issued parts cost now; null without cost:read, or when their costs are in more than one currency.",
    }),
    currency: z.string().nullable().openapi({
      description: "The currency of the costs; null without cost:read.",
    }),
    canEdit: z.boolean(),
    canIssue: z.boolean(),
    open: z.boolean(),
  })
  .openapi("MaintenancePartList");

const documentRefSchema = z
  .object({ documentId: z.string(), number: z.string() })
  .openapi("MaintenancePartDocument");

const reservedSchema = z
  .object({
    total: z.string(),
    orders: z.array(
      z.object({
        id: z.string(),
        number: z.string(),
        title: z.string(),
        status: z.string(),
        plannedStart: z.string().nullable(),
        quantity: z.string(),
      }),
    ),
    more: z.number().int(),
  })
  .openapi("MaintenanceReservedParts");

const json = <T extends z.ZodType>(schema: T) => ({
  required: true,
  content: { "application/json": { schema } },
});

async function rightsOf(c: Context) {
  const can = await workspacePermissionChecker(c);
  return {
    update: can({ maintenance: ["update"] }),
    issue: can({ stock: ["move"] }),
    cost: can({ cost: ["read"] }),
  };
}

const callerOf = (c: Context) => ({
  workspaceId: c.get("workspaceId") as string,
  userId: c.get("userId") as string,
});

const orderOwner = (c: Context<{ Variables: Variables }>): PartOwner => ({
  kind: "order",
  id: c.get("order").id,
});
const planOwner = (c: Context<{ Variables: Variables }>): PartOwner => ({
  kind: "plan",
  id: c.get("plan").id,
});

const listResponses = {
  200: jsonResponse("The parts", partListSchema),
  403: errorResponse(`Missing maintenance:read, or ${APP_OFF}`),
};
const writeResponses = {
  200: jsonResponse("The parts now", partListSchema),
  400: errorResponse("An invalid field, item, site or bin"),
  403: errorResponse(`Missing maintenance:update, or ${APP_OFF}`),
  409: errorResponse("The order is closed, or the part was issued"),
  422: errorResponse("The item is not in use, or too many parts"),
};

const routes = {
  listOrder: createRoute({
    method: "get",
    operationId: "listMaintenanceOrderParts",
    path: "/orders/{id}/parts",
    tags: TAGS,
    summary: "List an order's spare parts",
    description:
      "What the order takes, what was issued from stock and what is still reserved, with the stock documents that moved them. Needs maintenance:read.",
    middleware: [
      orderAccess,
      requireWorkspacePermission({ maintenance: ["read"] }),
      app,
    ] as const,
    request: { params: idParam },
    responses: { ...listResponses, 404: errorResponse(ORDER_NOT_FOUND) },
  }),
  addOrder: createRoute({
    method: "post",
    operationId: "addMaintenanceOrderPart",
    path: "/orders/{id}/parts",
    tags: TAGS,
    summary: "Add a spare part to an order",
    description:
      "Lists a part the work takes; nothing leaves stock until it is issued. Needs maintenance:update.",
    middleware: [
      orderAccess,
      requireWorkspacePermission({ maintenance: ["update"] }),
      app,
    ] as const,
    request: { params: idParam, body: json(addBody) },
    responses: { ...writeResponses, 404: errorResponse(ORDER_NOT_FOUND) },
  }),
  updateOrder: createRoute({
    method: "patch",
    operationId: "updateMaintenanceOrderPart",
    path: "/orders/{id}/parts/{partId}",
    tags: TAGS,
    summary: "Change an order's spare part",
    description: "Needs maintenance:update.",
    middleware: [
      orderAccess,
      requireWorkspacePermission({ maintenance: ["update"] }),
      app,
    ] as const,
    request: { params: partParam, body: json(updateBody) },
    responses: {
      ...writeResponses,
      404: errorResponse(`${ORDER_NOT_FOUND}, or ${PART_NOT_FOUND}`),
    },
  }),
  removeOrder: createRoute({
    method: "delete",
    operationId: "removeMaintenanceOrderPart",
    path: "/orders/{id}/parts/{partId}",
    tags: TAGS,
    summary: "Remove a spare part from an order",
    description:
      "Refused (409) while some of it is issued: bring it back first. Needs maintenance:update.",
    middleware: [
      orderAccess,
      requireWorkspacePermission({ maintenance: ["update"] }),
      app,
    ] as const,
    request: { params: partParam },
    responses: {
      ...writeResponses,
      404: errorResponse(`${ORDER_NOT_FOUND}, or ${PART_NOT_FOUND}`),
    },
  }),
  issue: createRoute({
    method: "post",
    operationId: "issueMaintenanceOrderPart",
    path: "/orders/{id}/parts/{partId}/issue",
    tags: TAGS,
    summary: "Issue a spare part from stock",
    description:
      "Takes the part out of stock for the order as a stock document of kind issue, with the order as its source. Voiding that document gives the quantity back. Needs maintenance:update and stock:move, and the Inventory app on.",
    middleware: [
      orderAccess,
      requireWorkspacePermission({
        maintenance: ["update"],
        stock: ["move"],
      }),
      app,
    ] as const,
    request: { params: partParam, body: json(issueBody) },
    responses: {
      200: jsonResponse("The stock document", documentRefSchema),
      400: errorResponse("An invalid field, site or bin"),
      403: errorResponse(
        `Missing maintenance:update or stock:move, or ${APP_OFF}`,
      ),
      404: errorResponse(`${ORDER_NOT_FOUND}, or ${PART_NOT_FOUND}`),
      ...preflightResponses,
    },
  }),
  return: createRoute({
    method: "post",
    operationId: "returnMaintenanceOrderPart",
    path: "/orders/{id}/parts/{partId}/return",
    tags: TAGS,
    summary: "Bring a spare part back to stock",
    description:
      "Puts issued parts back where they came from, or in the bin named. Also after the order is closed. Needs maintenance:update and stock:move, and the Inventory app on.",
    middleware: [
      orderAccess,
      requireWorkspacePermission({
        maintenance: ["update"],
        stock: ["move"],
      }),
      app,
    ] as const,
    request: { params: partParam, body: json(returnBody) },
    responses: {
      200: jsonResponse("The stock document", documentRefSchema),
      400: errorResponse("An invalid field or bin"),
      403: errorResponse(
        `Missing maintenance:update or stock:move, or ${APP_OFF}`,
      ),
      404: errorResponse(`${ORDER_NOT_FOUND}, or ${PART_NOT_FOUND}`),
      ...preflightResponses,
    },
  }),
  listPlan: createRoute({
    method: "get",
    operationId: "listMaintenancePlanParts",
    path: "/plans/{id}/parts",
    tags: TAGS,
    summary: "List a plan's spare parts",
    description:
      "Each order the plan creates gets a copy of these. Needs maintenance:read.",
    middleware: [
      planAccess,
      requireWorkspacePermission({ maintenance: ["read"] }),
      app,
    ] as const,
    request: { params: idParam },
    responses: { ...listResponses, 404: errorResponse(PLAN_NOT_FOUND) },
  }),
  addPlan: createRoute({
    method: "post",
    operationId: "addMaintenancePlanPart",
    path: "/plans/{id}/parts",
    tags: TAGS,
    summary: "Add a spare part to a plan",
    description:
      "Orders created from now on take it. Needs maintenance:update.",
    middleware: [
      planAccess,
      requireWorkspacePermission({ maintenance: ["update"] }),
      app,
    ] as const,
    request: { params: idParam, body: json(addBody) },
    responses: { ...writeResponses, 404: errorResponse(PLAN_NOT_FOUND) },
  }),
  updatePlan: createRoute({
    method: "patch",
    operationId: "updateMaintenancePlanPart",
    path: "/plans/{id}/parts/{partId}",
    tags: TAGS,
    summary: "Change a plan's spare part",
    description:
      "Orders already created keep their own copy. Needs maintenance:update.",
    middleware: [
      planAccess,
      requireWorkspacePermission({ maintenance: ["update"] }),
      app,
    ] as const,
    request: { params: partParam, body: json(updateBody) },
    responses: {
      ...writeResponses,
      404: errorResponse(`${PLAN_NOT_FOUND}, or ${PART_NOT_FOUND}`),
    },
  }),
  removePlan: createRoute({
    method: "delete",
    operationId: "removeMaintenancePlanPart",
    path: "/plans/{id}/parts/{partId}",
    tags: TAGS,
    summary: "Remove a spare part from a plan",
    description: "Needs maintenance:update.",
    middleware: [
      planAccess,
      requireWorkspacePermission({ maintenance: ["update"] }),
      app,
    ] as const,
    request: { params: partParam },
    responses: {
      ...writeResponses,
      404: errorResponse(`${PLAN_NOT_FOUND}, or ${PART_NOT_FOUND}`),
    },
  }),
  reserved: createRoute({
    method: "get",
    operationId: "getMaintenanceReservedParts",
    path: "/workspace/{workspaceId}/items/{itemId}/reserved",
    tags: TAGS,
    summary: "Stock reserved for maintenance",
    description:
      "What open maintenance orders still have to issue of one item, for its stock tab. Orders in projects the caller can't see are left out. Quantities only. Needs maintenance:read.",
    middleware: [
      workspaceAccess.fromParam(),
      requireWorkspacePermission({ maintenance: ["read"] }),
      app,
    ] as const,
    request: { params: itemParam },
    responses: {
      200: jsonResponse("The reserved quantity", reservedSchema),
      403: errorResponse(`Missing maintenance:read, or ${APP_OFF}`),
    },
  }),
};

async function orderParts(c: Context<{ Variables: Variables }>) {
  const order = c.get("order");
  return listParts(
    order.workspaceId,
    { kind: "order", id: order.id },
    await rightsOf(c),
    // The status cached on the order; it follows the task's column.
    order.lastStatus,
  );
}

async function planParts(c: Context<{ Variables: Variables }>) {
  const plan = c.get("plan");
  return listParts(
    plan.workspaceId,
    { kind: "plan", id: plan.id },
    await rightsOf(c),
  );
}

const partRoutes = apiRouter<Variables>()
  .openapi(routes.listOrder, async (c) => c.json(await orderParts(c), 200))
  .openapi(routes.addOrder, async (c) => {
    await addPart({
      ...callerOf(c),
      owner: orderOwner(c),
      input: c.req.valid("json"),
    });
    return c.json(await orderParts(c), 200);
  })
  .openapi(routes.updateOrder, async (c) => {
    await updatePart({
      ...callerOf(c),
      owner: orderOwner(c),
      partId: c.req.valid("param").partId,
      input: c.req.valid("json"),
    });
    return c.json(await orderParts(c), 200);
  })
  .openapi(routes.removeOrder, async (c) => {
    await removePart({
      ...callerOf(c),
      owner: orderOwner(c),
      partId: c.req.valid("param").partId,
    });
    return c.json(await orderParts(c), 200);
  })
  .openapi(routes.issue, async (c) => {
    const body = c.req.valid("json");
    const result = await issuePart({
      ...callerOf(c),
      orderId: c.get("order").id,
      partId: c.req.valid("param").partId,
      ...body,
    });
    return c.json(result, 200);
  })
  .openapi(routes.return, async (c) => {
    const body = c.req.valid("json");
    const result = await returnPart({
      ...callerOf(c),
      orderId: c.get("order").id,
      partId: c.req.valid("param").partId,
      ...body,
    });
    return c.json(result, 200);
  })
  .openapi(routes.listPlan, async (c) => c.json(await planParts(c), 200))
  .openapi(routes.addPlan, async (c) => {
    await addPart({
      ...callerOf(c),
      owner: planOwner(c),
      input: c.req.valid("json"),
    });
    return c.json(await planParts(c), 200);
  })
  .openapi(routes.updatePlan, async (c) => {
    await updatePart({
      ...callerOf(c),
      owner: planOwner(c),
      partId: c.req.valid("param").partId,
      input: c.req.valid("json"),
    });
    return c.json(await planParts(c), 200);
  })
  .openapi(routes.removePlan, async (c) => {
    await removePart({
      ...callerOf(c),
      owner: planOwner(c),
      partId: c.req.valid("param").partId,
    });
    return c.json(await planParts(c), 200);
  })
  .openapi(routes.reserved, async (c) => {
    const { workspaceId, itemId } = c.req.valid("param");
    return c.json(
      await reservedForItem(
        workspaceId,
        itemId,
        await requestHiddenProjectIds(c),
      ),
      200,
    );
  });

export default partRoutes;

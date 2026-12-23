import { and, eq, isNull } from "drizzle-orm";
import type { Context } from "hono";
import db from "../database";
import {
  purchaseOrderTable,
  taskTable,
  unitTable,
  userTable,
  workOrderTable,
} from "../database/schema";
import { rowAccess } from "../item/access";
import { ITEM_NOT_FOUND, type ItemRow, loadItem } from "../item/items";
import { requireItemsApp } from "../item/platform";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { isProductionAppOn } from "../production/platform";
import {
  notHiddenProject,
  requestHiddenProjectIds,
} from "../project/visibility";
import { isPurchasingAppOn } from "../purchasing/platform";
import {
  hasWorkspacePermission,
  requireWorkspacePermission,
} from "../utils/require-workspace-permission";
import { itemCostSchema } from "./response";
import { itemIdParam, setItemCostBody } from "./schema";
import {
  clearItemCost,
  companyCurrency,
  type ItemCostRow,
  loadItemCost,
  setItemCost,
} from "./service";

// The cost of an item. Mounted under /items. Seeing it needs cost:read;
// setting or clearing it needs item_cost:update as well.

const TAGS = ["Items"];
const APP_OFF = "the Items app is off in this workspace";

type Variables = BaseVariables & { workspaceId: string; item: ItemRow };

const fromItem = (permission: Record<string, string[]>) => [
  rowAccess("item", loadItem, ITEM_NOT_FOUND, "itemId"),
  requireWorkspacePermission(permission),
  requireItemsApp(),
];
const WRITE = { item_cost: ["update"], cost: ["read"] };

/** The purchase order a cost came from, for callers who may open it. */
async function orderOf(c: Context, item: ItemRow, cost: ItemCostRow) {
  const orderId = cost.sourceId;
  if (
    cost.source !== "purchase" ||
    !orderId ||
    !(await isPurchasingAppOn(item.workspaceId)) ||
    !(await hasWorkspacePermission(c, { purchase_order: ["read"] }))
  ) {
    return null;
  }
  const [order] = await db
    .select({ id: purchaseOrderTable.id, number: purchaseOrderTable.number })
    .from(purchaseOrderTable)
    .where(
      and(
        eq(purchaseOrderTable.id, orderId),
        eq(purchaseOrderTable.workspaceId, item.workspaceId),
        notHiddenProject(
          purchaseOrderTable.projectId,
          await requestHiddenProjectIds(c),
          { nullable: true },
        ),
      ),
    )
    .limit(1);
  return order ?? null;
}

/** The work order a cost came from, for callers who may open it. */
async function workOrderOf(c: Context, item: ItemRow, cost: ItemCostRow) {
  const orderId = cost.sourceId;
  if (
    cost.source !== "production" ||
    !orderId ||
    !(await isProductionAppOn(item.workspaceId)) ||
    !(await hasWorkspacePermission(c, { work_order: ["read"] }))
  ) {
    return null;
  }
  const [order] = await db
    .select({ id: workOrderTable.id, number: workOrderTable.number })
    .from(workOrderTable)
    .innerJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
    .where(
      and(
        eq(workOrderTable.id, orderId),
        eq(workOrderTable.workspaceId, item.workspaceId),
        isNull(taskTable.deletedAt),
        notHiddenProject(taskTable.projectId, await requestHiddenProjectIds(c)),
      ),
    )
    .limit(1);
  return order ?? null;
}

async function costOf(c: Context, item: ItemRow) {
  const [cost, currency, [unit]] = await Promise.all([
    loadItemCost(item.workspaceId, item.id),
    companyCurrency(db, item.workspaceId),
    db
      .select({ code: unitTable.code })
      .from(unitTable)
      .where(eq(unitTable.id, item.unitId))
      .limit(1),
  ]);
  const base = { currency, unitCode: unit?.code ?? "" };
  if (!cost) return { ...base, cost: null };
  const [order, workOrder, [person]] = await Promise.all([
    orderOf(c, item, cost),
    workOrderOf(c, item, cost),
    cost.updatedBy
      ? db
          .select({ name: userTable.name })
          .from(userTable)
          .where(eq(userTable.id, cost.updatedBy))
          .limit(1)
      : [],
  ]);
  return {
    ...base,
    cost: {
      unitCost: cost.unitCost.includes(".")
        ? cost.unitCost.replace(/\.?0+$/, "")
        : cost.unitCost,
      currency: cost.currency,
      source: cost.source,
      order,
      workOrder,
      locked: cost.locked,
      updatedByName: person?.name ?? null,
      updatedAt: cost.updatedAt,
    },
  };
}

const getRoute = createRoute({
  method: "get",
  operationId: "getItemCost",
  path: "/item/{itemId}/cost",
  tags: TAGS,
  summary: "Get an item's cost",
  description:
    "What one unit of the item costs now, and where the number came from: a purchase, a work order, or a person. The order is null for callers who can't open it. Needs cost:read.",
  middleware: fromItem({ cost: ["read"] }),
  request: { params: itemIdParam },
  responses: {
    200: jsonResponse("The cost, or null", itemCostSchema),
    403: errorResponse(`Missing cost:read, or ${APP_OFF}`),
    404: errorResponse(ITEM_NOT_FOUND),
  },
});

const setRoute = createRoute({
  method: "put",
  operationId: "setItemCost",
  path: "/item/{itemId}/cost",
  tags: TAGS,
  summary: "Set an item's cost",
  description:
    "Sets the cost by hand, in the company's currency. Locked, it stays when the item is bought or made at another cost; unlocked, the next receipt moves it. Needs item_cost:update and cost:read.",
  middleware: fromItem(WRITE),
  request: {
    params: itemIdParam,
    body: {
      required: true,
      content: { "application/json": { schema: setItemCostBody } },
    },
  },
  responses: {
    200: jsonResponse("The cost", itemCostSchema),
    400: errorResponse("An invalid cost"),
    403: errorResponse(`Missing item_cost:update or cost:read, or ${APP_OFF}`),
    404: errorResponse(ITEM_NOT_FOUND),
  },
});

const clearRoute = createRoute({
  method: "delete",
  operationId: "clearItemCost",
  path: "/item/{itemId}/cost",
  tags: TAGS,
  summary: "Clear an item's cost",
  description:
    "Removes the cost and its lock; the next receipt sets it again. Needs item_cost:update and cost:read.",
  middleware: fromItem(WRITE),
  request: { params: itemIdParam },
  responses: {
    200: jsonResponse("No cost", itemCostSchema),
    403: errorResponse(`Missing item_cost:update or cost:read, or ${APP_OFF}`),
    404: errorResponse(ITEM_NOT_FOUND),
  },
});

const itemCost = apiRouter<Variables>()
  .openapi(getRoute, async (c) => c.json(await costOf(c, c.get("item")), 200))
  .openapi(setRoute, async (c) => {
    const item = c.get("item");
    const { unitCost, locked } = c.req.valid("json");
    await setItemCost({
      workspaceId: item.workspaceId,
      userId: c.get("userId"),
      itemId: item.id,
      unitCost,
      locked,
    });
    return c.json(await costOf(c, item), 200);
  })
  .openapi(clearRoute, async (c) => {
    const item = c.get("item");
    await clearItemCost({
      workspaceId: item.workspaceId,
      userId: c.get("userId"),
      itemId: item.id,
    });
    return c.json(await costOf(c, item), 200);
  });

export default itemCost;

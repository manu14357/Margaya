import { requireInventoryApp } from "../inventory/platform";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
  z,
} from "../openapi";
import { requestHiddenProjectIds } from "../project/visibility";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { STOCK_ITEM_NOT_FOUND } from "./levels";
import { itemSupply, stockSupply, supplyRights } from "./supply";

// Supply and demand for the stock list and the item's stock panel (see
// supply.ts). Needs stock:read and the Inventory app; each other source
// needs its own right and app, and is null without them.

type Variables = BaseVariables & { workspaceId: string };

const MAX_ITEMS = 250;
const id = z.string().min(1).max(64);

const guarded = [
  workspaceAccess.fromParam(),
  requireWorkspacePermission({ stock: ["read"] }),
  requireInventoryApp(),
] as const;

const listQuery = z.object({
  itemIds: z
    .string()
    .max(MAX_ITEMS * 65)
    .transform((value) => [
      ...new Set(
        value
          .split(",")
          .map((part) => part.trim())
          .filter(Boolean),
      ),
    ])
    .pipe(z.array(id).min(1).max(MAX_ITEMS))
    .openapi({
      type: "string",
      description: `Item ids, separated by commas; at most ${MAX_ITEMS}.`,
    }),
  siteId: id.optional().openapi({
    description:
      "Only this site: its ledger, orders shipped to it, orders made or sold there.",
  }),
});
const itemParam = z.object({ workspaceId: z.string(), itemId: z.string() });
const itemQuery = z.object({ siteId: id.optional() });

const quantity = z.string().openapi({
  description: "Decimal text in the item's own unit.",
  example: "12.5",
});
const optional = (description: string) =>
  quantity.nullable().openapi({ description });

const figures = {
  itemId: z.string(),
  available: quantity,
  used30: quantity.openapi({
    description:
      "Used in the last 30 days: issued to orders and shipped, less what came back. Goods sent back to a supplier don't count.",
  }),
  used90: quantity.openapi({ description: "Used in the last 90 days." }),
  perDay30: quantity.openapi({ description: "used30 / 30." }),
  perDay90: quantity.openapi({ description: "used90 / 90." }),
  daysOfCover: z.number().int().nullable().openapi({
    description:
      "Whole days the available stock lasts at the 90-day pace; null without use in 90 days.",
  }),
  onOrder: optional(
    "Still to come on released purchase orders. Null without purchase_order:read or while Purchasing is off.",
  ),
  onWorkOrders: optional(
    "Still to issue to released, running and paused work orders. Null without work_order:read or while Production is off.",
  ),
  onSalesOrders: optional(
    "Still to ship on open sales orders. Null without sales_order:read or while Sales is off.",
  ),
  forecast: optional(
    "Expected demand of this week and the next three. Null without planning:read or while Planning is off.",
  ),
};

const supplyListSchema = z
  .object({
    today: z.string(),
    items: z.array(z.object(figures)),
  })
  .openapi("StockSupplyList");

const itemSupplySchema = z
  .object({
    today: z.string(),
    ...figures,
    weeks: z.array(z.object({ start: z.string(), used: quantity })).openapi({
      description:
        "Use per week over the last 13 weeks, oldest first, from Monday; the last is this week so far.",
    }),
    incoming: z
      .array(
        z.object({
          orderId: z.string(),
          number: z.string(),
          supplierName: z.string(),
          dueDate: z.string().nullable(),
          quantity,
          late: z.boolean(),
        }),
      )
      .nullable()
      .openapi({
        description:
          "Released purchase orders still to come, first due first, at most 10. Null without purchase_order:read.",
      }),
  })
  .openapi("ItemStockSupply");

const denied = errorResponse(
  "No workspace access, missing stock:read, or the Inventory app is off",
);

const listRoute = createRoute({
  method: "get",
  operationId: "listStockSupply",
  path: "/{workspaceId}/stock/supply",
  tags: ["Inventory"],
  summary: "List supply and demand of items",
  description:
    "For each item: use in the last 30 and 90 days from the stock ledger, use per day, days of cover, and what is on purchase orders, on work orders, on sales orders and forecast. One grouped query per source for every item. Needs stock:read; each order figure needs its own read right and app, and is null without them.",
  middleware: [...guarded] as const,
  request: { params: z.object({ workspaceId: z.string() }), query: listQuery },
  responses: {
    200: jsonResponse("The items' supply and demand", supplyListSchema),
    400: errorResponse("An invalid filter"),
    403: denied,
  },
});

const itemRoute = createRoute({
  method: "get",
  operationId: "getItemStockSupply",
  path: "/{workspaceId}/stock/items/{itemId}/supply",
  tags: ["Inventory"],
  summary: "Get an item's supply and demand",
  description:
    "The item's supply and demand figures, its use per week over the last 13 weeks, and the purchase orders it is still to come on. Orders of projects you can't see count and are not listed. Needs stock:read.",
  middleware: [...guarded] as const,
  request: { params: itemParam, query: itemQuery },
  responses: {
    200: jsonResponse("The item's supply and demand", itemSupplySchema),
    400: errorResponse("An invalid filter"),
    403: denied,
    404: errorResponse(STOCK_ITEM_NOT_FOUND),
  },
});

const supplyRoutes = apiRouter<Variables>()
  .openapi(listRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const { itemIds, siteId } = c.req.valid("query");
    return c.json(
      await stockSupply({
        workspaceId,
        itemIds,
        siteId,
        rights: await supplyRights(c, workspaceId),
      }),
      200,
    );
  })
  .openapi(itemRoute, async (c) => {
    const { workspaceId, itemId } = c.req.valid("param");
    return c.json(
      await itemSupply({
        workspaceId,
        itemId,
        siteId: c.req.valid("query").siteId,
        rights: await supplyRights(c, workspaceId),
        hiddenProjectIds: await requestHiddenProjectIds(c),
      }),
      200,
    );
  });

export default supplyRoutes;

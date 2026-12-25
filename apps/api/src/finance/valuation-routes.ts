import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
  z,
} from "../openapi";
import { INPUT_DAY_MESSAGE, isInputDay } from "../utils/calendar-date";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { requireWorkspaceApp } from "../workspace-app/gate";
import { stockValuation } from "./valuation";

// Stock valuation (tag "Finance"): value by item and site on a day under
// the workspace's costing method. Money: cost:read, in the Costing app,
// with the Inventory app on.

const TAGS = ["Finance"];

type Variables = BaseVariables & { workspaceId: string };

const valuationQuery = z.object({
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, INPUT_DAY_MESSAGE)
    .refine(isInputDay, INPUT_DAY_MESSAGE)
    .optional()
    .openapi({ description: "The day to value; the workspace's today." }),
  siteId: z.string().min(1).optional(),
  itemId: z.string().min(1).optional(),
  q: z.string().max(100).optional().openapi({
    description: "Part of an item number or name.",
  }),
});

const valuationSchema = z
  .object({
    date: z.string(),
    method: z.enum(["average", "fifo"]).openapi({
      description:
        "The method the day was valued with: first in, first out from the day it started, the average before.",
    }),
    currency: z.string().openapi({ description: "The company currency." }),
    totalValue: z.string(),
    missingCost: z.number().openapi({
      description: "Rows with stock but no cost, left out of the total.",
    }),
    truncated: z.boolean().openapi({
      description: "More than 2,000 rows matched; narrow the filters.",
    }),
    rows: z.array(
      z.object({
        itemId: z.string(),
        itemNumber: z.string(),
        itemRevision: z.string(),
        itemName: z.string(),
        siteId: z.string(),
        siteCode: z.string(),
        siteName: z.string(),
        onHand: z.string(),
        unitCost: z.string().nullable(),
        value: z.string().nullable().openapi({
          description: "Null: stock with no cost.",
        }),
      }),
    ),
  })
  .openapi("StockValuation");

const valuationRoute = createRoute({
  method: "get",
  operationId: "getStockValuation",
  path: "/workspace/{workspaceId}/valuation",
  tags: TAGS,
  summary: "Stock valuation",
  description:
    "What stock was worth on a day, by item and site, under the costing method (average, or first in, first out). Needs cost:read, with the Costing and Inventory apps on.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ cost: ["read"] }),
    requireWorkspaceApp("costing"),
    requireWorkspaceApp("inventory"),
  ] as const,
  request: {
    params: z.object({ workspaceId: z.string().min(1) }),
    query: valuationQuery,
  },
  responses: {
    200: jsonResponse("The valuation", valuationSchema),
    400: errorResponse("Invalid query"),
    403: errorResponse(
      "No workspace access, missing cost:read, or the Costing or Inventory app is off (code APP_DISABLED)",
    ),
  },
});

const valuationRouter = apiRouter<Variables>().openapi(
  valuationRoute,
  async (c) => {
    const query = c.req.valid("query");
    return c.json(
      await stockValuation({
        workspaceId: c.get("workspaceId"),
        date: query.date,
        siteId: query.siteId,
        itemId: query.itemId,
        search: query.q,
      }),
      200,
    );
  },
);

export default valuationRouter;

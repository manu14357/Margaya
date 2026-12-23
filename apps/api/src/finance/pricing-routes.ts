import { HTTPException } from "hono/http-exception";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { requireSalesApp } from "../sales/platform";
import {
  hasWorkspacePermission,
  requireWorkspacePermission,
} from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import {
  createPricingRule,
  deletePricingRule,
  listPricingRules,
  updatePricingRule,
} from "./pricing";
import {
  createPricingRuleBody,
  deletedPricingRuleSchema,
  pricingRuleListSchema,
  pricingRuleParam,
  pricingRuleSchema,
  quoteCostBody,
  quoteCostParam,
  quoteCostResultSchema,
  updatePricingRuleBody,
} from "./pricing-schema";
import { rollUpQuoteCost } from "./quote-cost";
import { workspaceIdParam } from "./schema";
import "./pricing-subscribers";

// Pricing rules and the quote cost roll-up (tag "Finance"), with the Sales
// app on. Rules are prices: pricing_rule:read to see them, :update to
// change them (admins and owners by default). The roll-up writes costs, so
// it needs cost:read next to sales_quote:update; a markup also sets prices,
// which needs sales_price:read.

const TAGS = ["Finance"];
const APP_OFF = "while the Sales app is off (code APP_DISABLED)";

type Variables = BaseVariables & { workspaceId: string };

const json = <T>(schema: T) => ({
  required: true,
  content: { "application/json": { schema } },
});

const listRoute = createRoute({
  method: "get",
  operationId: "listPricingRules",
  path: "/workspace/{workspaceId}/pricing-rules",
  tags: TAGS,
  summary: "List pricing rules",
  description:
    "Every pricing rule, active first, by priority. Needs pricing_rule:read.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ pricing_rule: ["read"] }),
    requireSalesApp(),
  ],
  request: { params: workspaceIdParam },
  responses: {
    200: jsonResponse("The rules", pricingRuleListSchema),
    403: errorResponse(`Missing pricing_rule:read, or ${APP_OFF}`),
  },
});

const createRuleRoute = createRoute({
  method: "post",
  operationId: "createPricingRule",
  path: "/workspace/{workspaceId}/pricing-rules",
  tags: TAGS,
  summary: "Create a pricing rule",
  description:
    "A rule that gives a price (in a currency) or a discount off the price list, for a customer or customer type, an item or item group, from a quantity, between dates. Needs pricing_rule:update.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ pricing_rule: ["update"] }),
    requireSalesApp(),
  ],
  request: { params: workspaceIdParam, body: json(createPricingRuleBody) },
  responses: {
    200: jsonResponse("The new rule", pricingRuleSchema),
    400: errorResponse("An invalid field, or a customer or item not found"),
    403: errorResponse(`Missing pricing_rule:update, or ${APP_OFF}`),
  },
});

const updateRuleRoute = createRoute({
  method: "patch",
  operationId: "updatePricingRule",
  path: "/workspace/{workspaceId}/pricing-rules/{pricingRuleId}",
  tags: TAGS,
  summary: "Update a pricing rule",
  description:
    "Changes the fields sent; active false turns it off. Lines priced already keep their price. Needs pricing_rule:update.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ pricing_rule: ["update"] }),
    requireSalesApp(),
  ],
  request: { params: pricingRuleParam, body: json(updatePricingRuleBody) },
  responses: {
    200: jsonResponse("The rule", pricingRuleSchema),
    400: errorResponse("An invalid field"),
    403: errorResponse(`Missing pricing_rule:update, or ${APP_OFF}`),
    404: errorResponse("Pricing rule not found"),
  },
});

const deleteRuleRoute = createRoute({
  method: "delete",
  operationId: "deletePricingRule",
  path: "/workspace/{workspaceId}/pricing-rules/{pricingRuleId}",
  tags: TAGS,
  summary: "Delete a pricing rule",
  description:
    "Lines it priced keep their price and its trace. Needs pricing_rule:update.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ pricing_rule: ["update"] }),
    requireSalesApp(),
  ],
  request: { params: pricingRuleParam },
  responses: {
    200: jsonResponse("The deleted rule", deletedPricingRuleSchema),
    403: errorResponse(`Missing pricing_rule:update, or ${APP_OFF}`),
    404: errorResponse("Pricing rule not found"),
  },
});

const quoteCostRoute = createRoute({
  method: "post",
  operationId: "rollUpSalesQuoteCost",
  path: "/workspace/{workspaceId}/quotes/{quoteId}/cost-rollup",
  tags: TAGS,
  summary: "Roll up a quote's cost",
  description:
    "Works out each quantity's cost on a draft quote from the item's default method (material, operations and outside work; setup once per quantity) and stores it. With markupPercent, each quantity's price becomes cost plus the markup; with markups, each part of the cost gets its own. Needs sales_quote:update and cost:read; a markup also needs sales_price:read.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ sales_quote: ["update"], cost: ["read"] }),
    requireSalesApp(),
  ],
  request: { params: quoteCostParam, body: json(quoteCostBody) },
  responses: {
    200: jsonResponse("What was rolled up", quoteCostResultSchema),
    400: errorResponse("An invalid markup, or both markupPercent and markups"),
    403: errorResponse(
      `Missing sales_quote:update, cost:read or sales_price:read, or ${APP_OFF}`,
    ),
    404: errorResponse("Quote or line not found"),
    409: errorResponse("The quote is not a draft (code STATUS_CONFLICT)"),
    422: errorResponse("No exchange rate from the costing currency"),
  },
});

const pricingRouter = apiRouter<Variables>()
  .openapi(listRoute, async (c) =>
    c.json(await listPricingRules(c.get("workspaceId")), 200),
  )
  .openapi(createRuleRoute, async (c) =>
    c.json(
      await createPricingRule({
        workspaceId: c.get("workspaceId"),
        userId: c.get("userId"),
        rule: c.req.valid("json"),
      }),
      200,
    ),
  )
  .openapi(updateRuleRoute, async (c) =>
    c.json(
      await updatePricingRule({
        workspaceId: c.get("workspaceId"),
        userId: c.get("userId"),
        pricingRuleId: c.req.valid("param").pricingRuleId,
        rule: c.req.valid("json"),
      }),
      200,
    ),
  )
  .openapi(deleteRuleRoute, async (c) =>
    c.json(
      await deletePricingRule({
        workspaceId: c.get("workspaceId"),
        userId: c.get("userId"),
        pricingRuleId: c.req.valid("param").pricingRuleId,
      }),
      200,
    ),
  )
  .openapi(quoteCostRoute, async (c) => {
    const body = c.req.valid("json");
    if (
      (body.markupPercent != null || body.markups != null) &&
      !(await hasWorkspacePermission(c, { sales_price: ["read"] }))
    ) {
      throw new HTTPException(403, {
        message: "Setting a price from cost needs sales_price:read",
      });
    }
    return c.json(
      await rollUpQuoteCost({
        workspaceId: c.get("workspaceId"),
        userId: c.get("userId"),
        quoteId: c.req.valid("param").quoteId,
        lineId: body.lineId ?? null,
        markupPercent: body.markupPercent ?? null,
        markups: body.markups ?? null,
        idempotencyKey: c.req.header("Idempotency-Key") ?? null,
      }),
      200,
    );
  });

export default pricingRouter;

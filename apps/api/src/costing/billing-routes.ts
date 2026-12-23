import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { userLocale } from "../pdf/service";
import { requestHiddenProjectIds } from "../project/visibility";
import { requireSalesApp } from "../sales/platform";
import {
  projectsCappedAgainst,
  requireWorkspacePermission,
} from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { requireWorkspaceApp } from "../workspace-app/gate";
import { billingPreview, runBilling } from "./billing";
import { billingPreviewSchema, billingRunSchema } from "./response";
import {
  billingPreviewQuery,
  billingRunBody,
  workspaceIdParam,
} from "./schema";

// Billing runs (tag "Costing"): billable time and expenses of projects become
// draft invoices for a customer. Seeing what would be billed and drafting it
// need cost:read (the amounts come from the cost ledger) with the rights to
// make invoices and see prices; both apps must be on.

const TAGS = ["Costing"];
const APPS_OFF = "while the Costing or Sales app is off (code APP_DISABLED)";
const BILLING = {
  cost: ["read"],
  sales_invoice: ["create"],
  sales_price: ["read"],
};
const RIGHTS = "cost:read, sales_invoice:create and sales_price:read";

type Variables = BaseVariables & { workspaceId: string };

const middleware = [
  workspaceAccess.fromParam(),
  requireWorkspacePermission(BILLING),
  requireWorkspaceApp("costing"),
  requireSalesApp(),
] as const;

const previewRoute = createRoute({
  method: "get",
  operationId: "previewBilling",
  path: "/workspace/{workspaceId}/billing/preview",
  tags: TAGS,
  summary: "Preview a billing run",
  description: `The billable time and expenses of the projects in the range that no invoice bills yet, as the invoice lines a run would draft, in the customer's currency (converted at today's exchange rate). Time is grouped per person and bill rate; each expense has its own line. A billed row corrected later shows as a negative line. Needs ${RIGHTS}.`,
  middleware: [...middleware] as const,
  request: { params: workspaceIdParam, query: billingPreviewQuery },
  responses: {
    200: jsonResponse("What a run would bill", billingPreviewSchema),
    400: errorResponse("A reversed range, more than two years or 50 projects"),
    403: errorResponse(`Missing ${RIGHTS}, or ${APPS_OFF}`),
    404: errorResponse("Customer or project not found"),
    422: errorResponse("No exchange rate, or too many rows"),
  },
});

const runRoute = createRoute({
  method: "post",
  operationId: "runBilling",
  path: "/workspace/{workspaceId}/billing/runs",
  tags: TAGS,
  summary: "Draft invoices for billable work",
  description: `Drafts invoices for the billable time and expenses the preview shows: one for all the projects, or one per project. Each row is marked as billed by its invoice; deleting or voiding the invoice frees it. The drafts are proposals a person checks and sends. An Idempotency-Key header makes a retry safe. Needs ${RIGHTS}.`,
  middleware: [...middleware] as const,
  request: {
    params: workspaceIdParam,
    body: {
      required: true,
      content: { "application/json": { schema: billingRunBody } },
    },
  },
  responses: {
    200: jsonResponse("The draft invoices", billingRunSchema),
    400: errorResponse("A reversed range, more than two years or 50 projects"),
    403: errorResponse(`Missing ${RIGHTS}, or ${APPS_OFF}`),
    404: errorResponse("Customer or project not found"),
    422: errorResponse(
      "Nothing to bill, no exchange rate, too many rows, or a customer that can't be billed",
    ),
  },
});

/** Projects the caller may not see, or whose project role withholds cost:read. */
async function excluded(c: Parameters<typeof requestHiddenProjectIds>[0]) {
  const hidden = await requestHiddenProjectIds(c);
  const capped = await projectsCappedAgainst(c, { cost: ["read"] });
  return [...new Set([...hidden, ...capped])];
}

const billingRoutes = apiRouter<Variables>()
  .openapi(previewRoute, async (c) => {
    const query = c.req.valid("query");
    return c.json(
      await billingPreview({
        workspaceId: c.get("workspaceId"),
        customerId: query.customerId,
        projectIds: query.projectIds.split(",").map((id) => id.trim()),
        from: query.from,
        to: query.to,
        excludedProjectIds: await excluded(c),
        locale: await userLocale(c.get("userId")),
      }),
      200,
    );
  })
  .openapi(runRoute, async (c) => {
    const body = c.req.valid("json");
    const userId = c.get("userId");
    return c.json(
      await runBilling({
        workspaceId: c.get("workspaceId"),
        userId,
        customerId: body.customerId,
        projectIds: body.projectIds,
        from: body.from,
        to: body.to,
        split: body.split,
        excludedProjectIds: await excluded(c),
        locale: await userLocale(userId),
        idempotencyKey: c.req.header("Idempotency-Key") ?? null,
      }),
      200,
    );
  });

export default billingRoutes;

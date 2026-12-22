import type { Context } from "hono";
import db from "../database";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
  z,
} from "../openapi";
import { requireProductionApp } from "../production/platform";
import { maySeePrices, requirePurchasingApp } from "../purchasing/platform";
import { maySeeSalesPrices, requireSalesApp } from "../sales/platform";
import { boundedRequestBody } from "../utils/bounded-request-body";
import { assertProjectPermission } from "../utils/project-permission-probe";
import {
  hasWorkspacePermission,
  requireWorkspacePermission,
} from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { prepareOrderTask } from "../work-order/service";
import { loadProductionSettings } from "../work-order/settings";
import {
  MAX_ORDER_IMPORT_BYTES,
  orderImportBody,
  orderImportReportSchema,
} from "./orders/common";
import { importPurchaseOrders } from "./orders/purchase-orders";
import { importSalesOrders } from "./orders/sales-orders";
import { importWorkOrders } from "./orders/work-orders";

// Imports that no single module owns: open sales, purchase and work orders
// at go-live, written through each order's own create function.

type Variables = BaseVariables & { workspaceId: string };

const TAGS = ["Import"];
const workspaceParam = z.object({ workspaceId: z.string() });
const body = {
  required: true,
  content: { "application/json": { schema: orderImportBody } },
};
const report = jsonResponse(
  "What was, or would be, written",
  orderImportReportSchema,
);
const tooLarge = errorResponse("The file is too large");
const RULES =
  "A row per order line; rows with the same order (its number in the other system) are one order, whose own columns come from its first row. Each order becomes a draft, made as the order form makes it. An order number imported before is skipped. The whole file is checked first, nothing is written while any row has a problem, and dryRun also tries every order and rolls it back, so its report shows what would be refused and the numbers the orders would get.";

const guard = (permission: Record<string, string[]>) => [
  workspaceAccess.fromParam(),
  boundedRequestBody(MAX_ORDER_IMPORT_BYTES * 2 + 4096),
  requireWorkspacePermission(permission),
];

const salesRoute = createRoute({
  method: "post",
  operationId: "importOpenSalesOrders",
  path: "/{workspaceId}/sales-orders",
  tags: TAGS,
  summary: "Import open sales orders from CSV",
  description: `${RULES} Columns: order, customer_number or customer, customer_po, order_date, site, currency, notes, then per line item (or description), quantity still to ship, unit, unit_price, discount_percent, promised_date, note. A price left out comes from the customer's price list; prices and discounts need sales_price:read. With createMissing, a customer named (not numbered) that doesn't exist is made first, for callers with customer:create. Needs sales_order:create and the Sales app.`,
  middleware: [
    ...guard({ sales_order: ["create"] }),
    requireSalesApp(),
  ] as const,
  request: { params: workspaceParam, body },
  responses: {
    200: report,
    403: errorResponse("Missing sales_order:create, or the Sales app is off"),
    413: tooLarge,
  },
});

const purchaseRoute = createRoute({
  method: "post",
  operationId: "importOpenPurchaseOrders",
  path: "/{workspaceId}/purchase-orders",
  tags: TAGS,
  summary: "Import open purchase orders from CSV",
  description: `${RULES} Columns: order, supplier_number or supplier, supplier_reference, order_date, site, currency, notes, then per line item (or description), supplier_part_number, quantity still to receive, unit, unit_price, required_date, promised_date, note. A price left out comes from the supplier's prices; prices need purchase_order:update or cost:read. With createMissing, a supplier named (not numbered) that doesn't exist is made first, for callers with supplier:create. Needs purchase_order:create and the Purchasing app.`,
  middleware: [
    ...guard({ purchase_order: ["create"] }),
    requirePurchasingApp(),
  ] as const,
  request: { params: workspaceParam, body },
  responses: {
    200: report,
    403: errorResponse(
      "Missing purchase_order:create, or the Purchasing app is off",
    ),
    413: tooLarge,
  },
});

const workRoute = createRoute({
  method: "post",
  operationId: "importOpenWorkOrders",
  path: "/{workspaceId}/work-orders",
  tags: TAGS,
  summary: "Import open work orders from CSV",
  description:
    "A row per order: order (its number in the other system), item, quantity still to make, start_date, due_date, priority, site, reference, customer, notes. Each order becomes a draft with the item's active method, and its task goes to the project for new orders in the Production settings. An order number imported before is skipped. The whole file is checked first, nothing is written while any row has a problem, and dryRun also tries every order and rolls it back. Needs work_order:create, task:create in that project, and the Production app.",
  middleware: [
    ...guard({ work_order: ["create"] }),
    requireProductionApp(),
  ] as const,
  request: { params: workspaceParam, body },
  responses: {
    200: report,
    403: errorResponse(
      "Missing work_order:create or task:create in the project, or the Production app is off",
    ),
    404: errorResponse("The project for new orders is hidden from you"),
    413: tooLarge,
  },
});

/** The settings' project for new orders, checked, with its card prepared. */
async function newOrderProject(c: Context) {
  const workspaceId = c.get("workspaceId") as string;
  const { defaultProjectId } = await loadProductionSettings(db, workspaceId);
  if (!defaultProjectId) return null;
  await assertProjectPermission(
    c,
    defaultProjectId,
    { work_order: ["create"], task: ["create"] },
    {
      notFound: "Project not found",
      forbidden: "Your role can't create tasks in this project",
    },
  );
  return {
    projectId: defaultProjectId,
    prepared: await prepareOrderTask(db, {
      projectId: defaultProjectId,
      userId: c.get("userId"),
    }),
  };
}

const recordImport = apiRouter<Variables>()
  .openapi(salesRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const result = await importSalesOrders({
      ...c.req.valid("json"),
      workspaceId,
      userId: c.get("userId"),
      prices: await maySeeSalesPrices(c),
      mayCreateCustomers: await hasWorkspacePermission(c, {
        customer: ["create"],
      }),
    });
    return c.json(result, 200);
  })
  .openapi(purchaseRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const result = await importPurchaseOrders({
      ...c.req.valid("json"),
      workspaceId,
      userId: c.get("userId"),
      prices: await maySeePrices(c),
      mayCreateSuppliers: await hasWorkspacePermission(c, {
        supplier: ["create"],
      }),
    });
    return c.json(result, 200);
  })
  .openapi(workRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const result = await importWorkOrders({
      ...c.req.valid("json"),
      workspaceId,
      userId: c.get("userId"),
      project: await newOrderProject(c),
    });
    return c.json(result, 200);
  });

export default recordImport;

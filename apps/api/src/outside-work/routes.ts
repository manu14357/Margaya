import { HTTPException } from "hono/http-exception";
import { isCurrencyCode } from "../costing/money";
import db from "../database";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
  z,
} from "../openapi";
import { maySeePrices, requirePurchasingApp } from "../purchasing/platform";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import {
  listSupplierProcesses,
  removeSupplierProcess,
  setSupplierProcess,
} from "./service";

// The processes a supplier does, with price and lead time. Mounted
// on the supplier router at /purchasing. Prices show only to who may see
// purchase prices (purchase_order:update or cost:read).

const TAGS = ["Purchasing"];
const money = z
  .string()
  .trim()
  .regex(/^\d{1,12}(\.\d{1,6})?$/, "A number such as 12 or 0.75");

const supplierParam = z.object({
  workspaceId: z.string(),
  supplierId: z.string(),
});
const oneParam = supplierParam.extend({ processId: z.string() });
const processParam = z.object({
  workspaceId: z.string(),
  processId: z.string(),
});

const access = (
  permission: Parameters<typeof requireWorkspacePermission>[0],
) => [
  workspaceAccess.fromParam(),
  requireWorkspacePermission(permission),
  requirePurchasingApp(),
];
const denied = (what: string) =>
  errorResponse(
    `Missing ${what}, or the Purchasing app is off in this workspace`,
  );

const processSchema = z
  .object({
    id: z.string(),
    supplierId: z.string(),
    supplierName: z.string(),
    processId: z.string(),
    processName: z.string(),
    unitPrice: z.string().nullable(),
    minimumPrice: z.string().nullable(),
    currency: z.string(),
    leadDays: z.number().int(),
    note: z.string().nullable(),
  })
  .openapi("SupplierProcess");
const listSchema = z
  .object({ processes: z.array(processSchema) })
  .openapi("SupplierProcessList");

const listRoute = createRoute({
  method: "get",
  operationId: "listSupplierProcesses",
  path: "/{workspaceId}/suppliers/{supplierId}/processes",
  tags: TAGS,
  summary: "List a supplier's processes",
  description:
    "The outside work the supplier does, with lead time. Prices are null without purchase_order:update or cost:read. Needs supplier:read.",
  middleware: access({ supplier: ["read"] }),
  request: { params: supplierParam },
  responses: {
    200: jsonResponse("The processes", listSchema),
    403: denied("supplier:read"),
  },
});

const byProcessRoute = createRoute({
  method: "get",
  operationId: "listProcessSuppliers",
  path: "/{workspaceId}/processes/{processId}/suppliers",
  tags: TAGS,
  summary: "List the suppliers of a process",
  description:
    "Who can do this outside process, for choosing a supplier. Prices as for the supplier's list. Needs supplier:read.",
  middleware: access({ supplier: ["read"] }),
  request: { params: processParam },
  responses: {
    200: jsonResponse("The suppliers", listSchema),
    403: denied("supplier:read"),
  },
});

const setRoute = createRoute({
  method: "put",
  operationId: "setSupplierProcess",
  path: "/{workspaceId}/suppliers/{supplierId}/processes/{processId}",
  tags: TAGS,
  summary: "Add or change a supplier's process",
  description:
    "Price per piece, a minimum charge, the currency (the supplier's by default) and lead time in days. Needs supplier:update.",
  middleware: access({ supplier: ["update"] }),
  request: {
    params: oneParam,
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z
            .object({
              unitPrice: money.optional(),
              minimumPrice: money.optional(),
              currency: z
                .string()
                .regex(/^[A-Za-z]{3}$/, "Use a three-letter currency code")
                .refine(isCurrencyCode, "not a currency code")
                .optional(),
              leadDays: z.number().int().min(0).max(3650).optional(),
              note: z.string().trim().max(1000).nullable().optional(),
            })
            .openapi("SupplierProcessInput"),
        },
      },
    },
  },
  responses: {
    200: jsonResponse("The supplier's processes", listSchema),
    400: errorResponse("An invalid field"),
    403: denied("supplier:update"),
    404: errorResponse("Unknown supplier or process"),
  },
});

const removeRoute = createRoute({
  method: "delete",
  operationId: "removeSupplierProcess",
  path: "/{workspaceId}/suppliers/{supplierId}/processes/{processId}",
  tags: TAGS,
  summary: "Remove a supplier's process",
  description:
    "Outside work already sent keeps its purchase order. Needs supplier:update.",
  middleware: access({ supplier: ["update"] }),
  request: { params: oneParam },
  responses: {
    200: jsonResponse("The supplier's processes", listSchema),
    403: denied("supplier:update"),
    404: errorResponse("The supplier has no such process"),
  },
});

type Row = Awaited<ReturnType<typeof listSupplierProcesses>>[number];
const shown = (rows: Row[], prices: boolean) =>
  rows.map((row) => ({
    ...row,
    unitPrice: prices ? row.unitPrice : null,
    minimumPrice: prices ? row.minimumPrice : null,
  }));

const supplierProcesses = apiRouter<BaseVariables>()
  .openapi(listRoute, async (c) => {
    const { workspaceId, supplierId } = c.req.valid("param");
    const rows = await listSupplierProcesses(db, workspaceId, { supplierId });
    return c.json({ processes: shown(rows, await maySeePrices(c)) }, 200);
  })
  .openapi(byProcessRoute, async (c) => {
    const { workspaceId, processId } = c.req.valid("param");
    const rows = await listSupplierProcesses(db, workspaceId, { processId });
    return c.json({ processes: shown(rows, await maySeePrices(c)) }, 200);
  })
  .openapi(setRoute, async (c) => {
    const { workspaceId, supplierId, processId } = c.req.valid("param");
    const body = c.req.valid("json");
    const prices = await maySeePrices(c);
    if (
      !prices &&
      (body.unitPrice !== undefined || body.minimumPrice !== undefined)
    ) {
      throw new HTTPException(403, {
        message: "Setting a price needs purchase_order:update or cost:read",
      });
    }
    await setSupplierProcess(db, {
      workspaceId,
      supplierId,
      processId,
      userId: c.get("userId"),
      ...body,
    });
    const rows = await listSupplierProcesses(db, workspaceId, { supplierId });
    return c.json({ processes: shown(rows, prices) }, 200);
  })
  .openapi(removeRoute, async (c) => {
    const { workspaceId, supplierId, processId } = c.req.valid("param");
    await removeSupplierProcess(db, { workspaceId, supplierId, processId });
    const rows = await listSupplierProcesses(db, workspaceId, { supplierId });
    return c.json({ processes: shown(rows, await maySeePrices(c)) }, 200);
  });

export default supplierProcesses;

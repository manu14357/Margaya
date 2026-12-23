import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import {
  deletedTaxCodeSchema,
  financeSettingsSchema,
  taxCodeListSchema,
  taxCodeSchema,
} from "./response";
import {
  createTaxCodeBody,
  financeSettingsBody,
  taxCodeParam,
  updateTaxCodeBody,
  workspaceIdParam,
} from "./schema";
import { getFinanceSettings, saveFinanceSettings } from "./settings";
import {
  createTaxCode,
  deleteTaxCode,
  listTaxCodes,
  updateTaxCode,
} from "./tax-codes";
import "./subscribers";

// Finance settings and tax codes (tag "Finance"). Neither holds an amount:
// every member reads them, workspace:manage_settings changes them. They
// serve Purchasing, Sales and Costing alike, so no single app gates them.

const TAGS = ["Finance"];

type Variables = BaseVariables & { workspaceId: string };

const json = <T>(schema: T) => ({
  required: true,
  content: { "application/json": { schema } },
});

const getSettingsRoute = createRoute({
  method: "get",
  operationId: "getFinanceSettings",
  path: "/workspace/{workspaceId}/settings",
  tags: TAGS,
  summary: "Get finance settings",
  description:
    "The costing method, the supplier bill match tolerances and the budget control. Holds no amounts, so every member may read it.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ workspace: ["read"] }),
  ] as const,
  request: { params: workspaceIdParam },
  responses: {
    200: jsonResponse("The settings", financeSettingsSchema),
    403: errorResponse("No workspace access"),
  },
});

const updateSettingsRoute = createRoute({
  method: "put",
  operationId: "updateFinanceSettings",
  path: "/workspace/{workspaceId}/settings",
  tags: TAGS,
  summary: "Update finance settings",
  description:
    "Change what the body names. A new costing method counts only for stock movements from now on. Needs workspace:manage_settings.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ workspace: ["manage_settings"] }),
  ] as const,
  request: { params: workspaceIdParam, body: json(financeSettingsBody) },
  responses: {
    200: jsonResponse("The saved settings", financeSettingsSchema),
    400: errorResponse("Invalid body"),
    403: errorResponse("No workspace access or missing manage_settings"),
  },
});

const listTaxCodesRoute = createRoute({
  method: "get",
  operationId: "listTaxCodes",
  path: "/workspace/{workspaceId}/tax-codes",
  tags: TAGS,
  summary: "List tax codes",
  description: "Every tax code of the workspace, turned off ones included.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ workspace: ["read"] }),
  ] as const,
  request: { params: workspaceIdParam },
  responses: {
    200: jsonResponse("The tax codes", taxCodeListSchema),
    403: errorResponse("No workspace access"),
  },
});

const createTaxCodeRoute = createRoute({
  method: "post",
  operationId: "createTaxCode",
  path: "/workspace/{workspaceId}/tax-codes",
  tags: TAGS,
  summary: "Create a tax code",
  description: "Needs workspace:manage_settings.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ workspace: ["manage_settings"] }),
  ] as const,
  request: { params: workspaceIdParam, body: json(createTaxCodeBody) },
  responses: {
    200: jsonResponse("The new tax code", taxCodeSchema),
    400: errorResponse("Invalid body"),
    403: errorResponse("No workspace access or missing manage_settings"),
    409: errorResponse("A code with that name exists"),
  },
});

const updateTaxCodeRoute = createRoute({
  method: "patch",
  operationId: "updateTaxCode",
  path: "/workspace/{workspaceId}/tax-codes/{taxCodeId}",
  tags: TAGS,
  summary: "Update a tax code",
  description:
    "Rename it, change its rate or turn it off. Lines already written keep the rate they were given. Needs workspace:manage_settings.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ workspace: ["manage_settings"] }),
  ] as const,
  request: { params: taxCodeParam, body: json(updateTaxCodeBody) },
  responses: {
    200: jsonResponse("The tax code", taxCodeSchema),
    400: errorResponse("Invalid body"),
    403: errorResponse("No workspace access or missing manage_settings"),
    404: errorResponse("Tax code not found"),
    409: errorResponse("A code with that name exists"),
  },
});

const deleteTaxCodeRoute = createRoute({
  method: "delete",
  operationId: "deleteTaxCode",
  path: "/workspace/{workspaceId}/tax-codes/{taxCodeId}",
  tags: TAGS,
  summary: "Delete a tax code",
  description:
    "Only a code no document line names; otherwise 409, turn it off instead. Needs workspace:manage_settings.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ workspace: ["manage_settings"] }),
  ] as const,
  request: { params: taxCodeParam },
  responses: {
    200: jsonResponse("The deleted tax code", deletedTaxCodeSchema),
    403: errorResponse("No workspace access or missing manage_settings"),
    404: errorResponse("Tax code not found"),
    409: errorResponse("The code is on documents"),
  },
});

const financeSettingsRouter = apiRouter<Variables>()
  .openapi(getSettingsRoute, async (c) =>
    c.json(await getFinanceSettings(c.get("workspaceId")), 200),
  )
  .openapi(updateSettingsRoute, async (c) =>
    c.json(
      await saveFinanceSettings({
        workspaceId: c.get("workspaceId"),
        userId: c.get("userId"),
        patch: c.req.valid("json"),
      }),
      200,
    ),
  )
  .openapi(listTaxCodesRoute, async (c) =>
    c.json(await listTaxCodes(c.get("workspaceId")), 200),
  )
  .openapi(createTaxCodeRoute, async (c) =>
    c.json(
      await createTaxCode({
        workspaceId: c.get("workspaceId"),
        userId: c.get("userId"),
        ...c.req.valid("json"),
      }),
      200,
    ),
  )
  .openapi(updateTaxCodeRoute, async (c) =>
    c.json(
      await updateTaxCode({
        workspaceId: c.get("workspaceId"),
        userId: c.get("userId"),
        taxCodeId: c.req.valid("param").taxCodeId,
        ...c.req.valid("json"),
      }),
      200,
    ),
  )
  .openapi(deleteTaxCodeRoute, async (c) =>
    c.json(
      await deleteTaxCode({
        workspaceId: c.get("workspaceId"),
        userId: c.get("userId"),
        taxCodeId: c.req.valid("param").taxCodeId,
      }),
      200,
    ),
  );

export default financeSettingsRouter;

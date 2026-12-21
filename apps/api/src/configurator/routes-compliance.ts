import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import {
  apiRouter,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { hasWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceToday } from "../utils/timezone";
import {
  complianceCsv,
  complianceReport,
  deleteDeclaration,
  deleteSubstance,
  itemDeclarations,
  listSubstances,
  loadDeclaration,
  saveDeclaration,
  saveSubstance,
  supplierDeclarations,
} from "./compliance";
import {
  complianceReportSchema,
  declarationListSchema,
  okSchema,
  savedDeclarationSchema,
  substanceListSchema,
} from "./response";
import {
  conflict,
  denied,
  invalid,
  itemGone,
  json,
  onItem,
  onWorkspace,
  unprocessable,
  type Variables,
} from "./route-kit";
import {
  declarationBody,
  declarationParam,
  itemParam,
  substanceBody,
  substanceParam,
  supplierParam,
  workspaceParam,
} from "./schema";

// Compliance (tag "Compliance"): substances of concern, declarations for
// items, suppliers and suppliers' items, and the report of a finished item
// through its BOM. Reads need item:read; substances item_settings:manage; a
// declaration that names an item item:update, a supplier-wide one
// supplier:update. Items app on.

const TAGS = ["Compliance"];
const userOf = (c: Context) => c.get("userId") as string;
const ITEM_READ = { item: ["read"] };
const SETTINGS = { item: ["read"], item_settings: ["manage"] };

/** An item's declaration needs item:update, a supplier-wide one supplier:update. */
async function assertMayDeclare(
  c: Context,
  subject: { itemId: string | null; supplierId: string | null },
) {
  const allowed = subject.itemId
    ? await hasWorkspacePermission(c, { item: ["update"] })
    : await hasWorkspacePermission(c, { supplier: ["update"] });
  if (!allowed) {
    throw new HTTPException(403, {
      message: subject.itemId
        ? "Missing item:update"
        : "Missing supplier:update",
    });
  }
}

const substancesRoute = createRoute({
  method: "get",
  operationId: "listComplianceSubstances",
  path: "/{workspaceId}/substances",
  tags: TAGS,
  summary: "List substances of concern",
  description:
    "Per regulation (RoHS, REACH, conflict minerals), archived ones too. Needs item:read.",
  middleware: onWorkspace(ITEM_READ),
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The substances", substanceListSchema),
    403: denied("item:read"),
  },
});

const saveSubstanceRoute = createRoute({
  method: "put",
  operationId: "saveComplianceSubstance",
  path: "/{workspaceId}/substances",
  tags: TAGS,
  summary: "Add or change a substance",
  description: "Needs item_settings:manage.",
  middleware: onWorkspace(SETTINGS),
  request: { params: workspaceParam, body: json(substanceBody) },
  responses: {
    200: jsonResponse("The substances", substanceListSchema),
    400: invalid,
    403: denied("item_settings:manage"),
    404: errorResponse("Unknown substance"),
    409: conflict,
    422: unprocessable,
  },
});

const deleteSubstanceRoute = createRoute({
  method: "delete",
  operationId: "deleteComplianceSubstance",
  path: "/{workspaceId}/substances/{substanceId}",
  tags: TAGS,
  summary: "Delete a substance",
  description:
    "Refused while declarations name it; archive it instead. Needs item_settings:manage.",
  middleware: onWorkspace(SETTINGS),
  request: { params: substanceParam },
  responses: {
    200: jsonResponse("The substances", substanceListSchema),
    403: denied("item_settings:manage"),
    404: errorResponse("Unknown substance"),
    409: conflict,
  },
});

const itemDeclarationsRoute = createRoute({
  method: "get",
  operationId: "listItemDeclarations",
  path: "/item/{itemId}/declarations",
  tags: TAGS,
  summary: "List an item's declarations",
  description:
    "Its own and its suppliers' declarations for it. Needs item:read.",
  middleware: onItem(ITEM_READ),
  request: { params: itemParam },
  responses: {
    200: jsonResponse("The declarations", declarationListSchema),
    403: denied("item:read"),
    404: itemGone,
  },
});

const supplierDeclarationsRoute = createRoute({
  method: "get",
  operationId: "listSupplierDeclarations",
  path: "/{workspaceId}/suppliers/{supplierId}/declarations",
  tags: TAGS,
  summary: "List a supplier's declarations",
  description: "Supplier-wide and per item. Needs item:read and supplier:read.",
  middleware: onWorkspace({ item: ["read"], supplier: ["read"] }),
  request: { params: supplierParam },
  responses: {
    200: jsonResponse("The declarations", declarationListSchema),
    403: denied("item:read and supplier:read"),
  },
});

const saveDeclarationRoute = createRoute({
  method: "put",
  operationId: "saveComplianceDeclaration",
  path: "/{workspaceId}/declarations",
  tags: TAGS,
  summary: "Declare compliance",
  description:
    "For an item, a supplier (everything it supplies) or a supplier's item; saving the same regulation and subject again replaces it. With the substances it contains. Naming an item needs item:update; a supplier alone supplier:update.",
  middleware: onWorkspace(ITEM_READ),
  request: { params: workspaceParam, body: json(declarationBody) },
  responses: {
    200: jsonResponse("Saved", savedDeclarationSchema),
    400: invalid,
    403: denied("item:update or supplier:update"),
    404: errorResponse("Unknown item or supplier"),
  },
});

const deleteDeclarationRoute = createRoute({
  method: "delete",
  operationId: "deleteComplianceDeclaration",
  path: "/{workspaceId}/declarations/{declarationId}",
  tags: TAGS,
  summary: "Delete a declaration",
  description:
    "Needs item:update for an item's declaration, supplier:update for a supplier-wide one.",
  middleware: onWorkspace(ITEM_READ),
  request: { params: declarationParam },
  responses: {
    200: jsonResponse("Deleted", okSchema),
    403: denied("item:update or supplier:update"),
    404: errorResponse("Unknown declaration"),
  },
});

const reportRoute = createRoute({
  method: "get",
  operationId: "getComplianceReport",
  path: "/item/{itemId}/compliance",
  tags: TAGS,
  summary: "Get the compliance report of an item",
  description:
    "Per regulation, each part of the BOM with its status and where it comes from: its own declaration, its suppliers' item or supplier-wide declarations, or its components (a made part is never better than its worst component). Expired declarations count as unknown. Needs item:read.",
  middleware: onItem(ITEM_READ),
  request: { params: itemParam },
  responses: {
    200: jsonResponse("The report", complianceReportSchema),
    403: denied("item:read"),
    404: itemGone,
  },
});

const reportCsvRoute = createRoute({
  method: "get",
  operationId: "exportComplianceReport",
  path: "/item/{itemId}/compliance/export",
  tags: TAGS,
  summary: "Export the compliance report as CSV",
  description:
    "The same rows as the report, every regulation. Needs item:read.",
  middleware: onItem(ITEM_READ),
  request: { params: itemParam },
  responses: {
    200: {
      description: "The CSV file",
      content: { "text/csv": { schema: { type: "string" as const } } },
    },
    403: denied("item:read"),
    404: itemGone,
  },
});

const complianceRoutes = apiRouter<Variables>()
  .openapi(substancesRoute, async (c) =>
    c.json(await listSubstances(c.req.valid("param").workspaceId), 200),
  )
  .openapi(saveSubstanceRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    await saveSubstance(workspaceId, userOf(c), c.req.valid("json"));
    return c.json(await listSubstances(workspaceId), 200);
  })
  .openapi(deleteSubstanceRoute, async (c) => {
    const { workspaceId, substanceId } = c.req.valid("param");
    await deleteSubstance(workspaceId, userOf(c), substanceId);
    return c.json(await listSubstances(workspaceId), 200);
  })
  .openapi(itemDeclarationsRoute, async (c) =>
    c.json(await itemDeclarations(c.get("item")), 200),
  )
  .openapi(supplierDeclarationsRoute, async (c) => {
    const { workspaceId, supplierId } = c.req.valid("param");
    return c.json(await supplierDeclarations(workspaceId, supplierId), 200);
  })
  .openapi(saveDeclarationRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const body = c.req.valid("json");
    await assertMayDeclare(c, {
      itemId: body.itemId ?? null,
      supplierId: body.supplierId ?? null,
    });
    const id = await saveDeclaration(workspaceId, userOf(c), body);
    return c.json({ id }, 200);
  })
  .openapi(deleteDeclarationRoute, async (c) => {
    const { workspaceId, declarationId } = c.req.valid("param");
    const declaration = await loadDeclaration(workspaceId, declarationId);
    if (!declaration)
      throw new HTTPException(404, { message: "Declaration not found" });
    await assertMayDeclare(c, declaration);
    await deleteDeclaration(workspaceId, userOf(c), declaration);
    return c.json({ ok: true as const }, 200);
  })
  .openapi(reportRoute, async (c) => {
    const item = c.get("item");
    return c.json(
      await complianceReport(item, await workspaceToday(item.workspaceId)),
      200,
    );
  })
  .openapi(reportCsvRoute, async (c) => {
    const item = c.get("item");
    const report = await complianceReport(
      item,
      await workspaceToday(item.workspaceId),
    );
    return c.body(complianceCsv(report), 200, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="compliance-${item.number.replace(/[^A-Za-z0-9._-]/g, "_")}.csv"`,
    });
  });

export default complianceRoutes;

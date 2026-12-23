import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { publishEvent } from "../events";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { requestHiddenProjectIds } from "../project/visibility";
import { maySeePrices, requirePurchasingApp } from "../purchasing/platform";
import { boundedRequestBody } from "../utils/bounded-request-body";
import { preflightResponses } from "../utils/posting";
import {
  hasWorkspacePermission,
  requireWorkspacePermission,
} from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { moveSupplier, settleSupplierApproval } from "./approval";
import {
  addContact,
  addLocation,
  removeContact,
  removeLocation,
  updateContact,
  updateLocation,
} from "./contacts";
import { importSuppliers } from "./csv";
import { loadSupplier } from "./lookup";
import { createRequestProject } from "./request-project";
import {
  createRequest,
  listRequests,
  orderFromRequest,
  REQUEST_NOT_FOUND,
  requestDetail,
} from "./requests";
import {
  createdOrderSchema,
  deletedSchema,
  purchaseRequestDetailSchema,
  purchaseRequestListSchema,
  purchaseRequestSchema,
  purchasingSettingsSchema,
  requestProjectSchema,
  supplierContactSchema,
  supplierDetailSchema,
  supplierImportReportSchema,
  supplierItemImportReportSchema,
  supplierItemListSchema,
  supplierItemSchema,
  supplierListSchema,
  supplierLocationSchema,
} from "./response";
import {
  contactParam,
  createContactBody,
  createLocationBody,
  createRequestBody,
  createSupplierBody,
  createSupplierItemBody,
  importSupplierItemsBody,
  importSuppliersBody,
  itemSuppliersQuery,
  listItemsQuery,
  listRequestsQuery,
  listSuppliersQuery,
  locationParam,
  orderFromRequestBody,
  requestParam,
  setPricesBody,
  supplierItemParam,
  supplierParam,
  supplierStatusBody,
  updateContactBody,
  updateLocationBody,
  updateSettingsBody,
  updateSupplierBody,
  updateSupplierItemBody,
  workspaceParam,
} from "./schema";
import {
  liveProject,
  loadPurchasingSettings,
  type PurchasingSettings,
  updatePurchasingSettings,
} from "./settings";
import { importSupplierItems } from "./supplier-item-csv";
import {
  addSupplierItem,
  exportSupplierItems,
  listSupplierItems,
  removeSupplierItem,
  setSupplierItemPrices,
  updateSupplierItem,
} from "./supplier-items";
import {
  createSupplier,
  deleteSupplier,
  listSuppliers,
  SUPPLIER_IN_USE,
  supplierDetail,
  updateSupplier,
} from "./suppliers";
import {
  MAX_IMPORT_BYTES,
  MAX_ITEM_IMPORT_BYTES,
  SUPPLIER_ITEM_NOT_FOUND,
  SUPPLIER_NOT_FOUND,
} from "./types";
import "./records";
import "./subscribers";
import supplierProcesses from "../outside-work/routes";
import supplierPortal from "../supplier-portal";
import supplierPerformanceRoutes from "./performance";

// Suppliers, their items and prices, purchase requests and the Purchasing
// settings. Mounted under /purchasing. Every route needs the Purchasing app
// on and a permission; prices are null without purchase_order:update or
// cost:read, and only people who see them may change them.

const TAGS = ["Purchasing"];
const APP_OFF = "the Purchasing app is off in this workspace";

type Variables = BaseVariables & { workspaceId: string };

const access = (permission: Record<string, string[]>) => [
  workspaceAccess.fromParam(),
  requireWorkspacePermission(permission),
  requirePurchasingApp(),
];
const json = <Schema>(schema: Schema) => ({
  required: true,
  content: { "application/json": { schema } },
});
const denied = (permission: string) =>
  errorResponse(`Missing ${permission}, or ${APP_OFF}`);
const gone = errorResponse(SUPPLIER_NOT_FOUND);
const invalid = errorResponse("An invalid field");

// --- suppliers --------------------------------------------------------------

const listRoute = createRoute({
  method: "get",
  operationId: "listSuppliers",
  path: "/{workspaceId}/suppliers",
  tags: TAGS,
  summary: "List suppliers",
  description:
    "Suppliers by name, 50 a page by default, with the default contact. Filters: text (name, number, email, account number, contact), status, approval, stage and an item they sell. Holds no prices. Needs supplier:read.",
  middleware: access({ supplier: ["read"] }),
  request: { params: workspaceParam, query: listSuppliersQuery },
  responses: {
    200: jsonResponse("A page of suppliers", supplierListSchema),
    400: errorResponse("An invalid filter or cursor"),
    403: denied("supplier:read"),
  },
});

const createSupplierRoute = createRoute({
  method: "post",
  operationId: "createSupplier",
  path: "/{workspaceId}/suppliers",
  tags: TAGS,
  summary: "Create a supplier",
  description:
    "Adds an active supplier with the next number. A name already used is refused (422); one that looks like a supplier already there (name, tax ID, web address or email) warns first (409). Needs supplier:create.",
  middleware: access({ supplier: ["create"] }),
  request: { params: workspaceParam, body: json(createSupplierBody) },
  responses: {
    200: jsonResponse("The new supplier", supplierDetailSchema),
    400: invalid,
    403: denied("supplier:create"),
    ...preflightResponses,
  },
});

const importRoute = createRoute({
  method: "post",
  operationId: "importSuppliers",
  path: "/{workspaceId}/suppliers/import",
  tags: TAGS,
  summary: "Import suppliers from CSV",
  description:
    "Columns as the list export. A row matches a supplier by number, else by name. Suppliers already there are left alone unless existing is update; the report lists every difference either way. The whole file is checked first and nothing is written while any row has a problem; dryRun only reports. An import never approves, never changes a status, contact or address of a supplier already there, and never changes the name or tax ID of an approved one. Needs supplier:create and supplier:update.",
  middleware: [
    workspaceAccess.fromParam(),
    boundedRequestBody(MAX_IMPORT_BYTES * 2 + 4096),
    requireWorkspacePermission({ supplier: ["create", "update"] }),
    requirePurchasingApp(),
  ] as const,
  request: { params: workspaceParam, body: json(importSuppliersBody) },
  responses: {
    200: jsonResponse(
      "What was, or would be, written",
      supplierImportReportSchema,
    ),
    403: denied("supplier:create or supplier:update"),
    413: errorResponse("The file is too large"),
  },
});

const getRoute = createRoute({
  method: "get",
  operationId: "getSupplier",
  path: "/{workspaceId}/suppliers/{supplierId}",
  tags: TAGS,
  summary: "Get a supplier",
  description:
    "A supplier with its contacts, addresses, approval and the status moves the caller may make. Holds no prices. Needs supplier:read.",
  middleware: access({ supplier: ["read"] }),
  request: { params: supplierParam },
  responses: {
    200: jsonResponse("The supplier", supplierDetailSchema),
    403: denied("supplier:read"),
    404: gone,
  },
});

const updateRoute = createRoute({
  method: "patch",
  operationId: "updateSupplier",
  path: "/{workspaceId}/suppliers/{supplierId}",
  tags: TAGS,
  summary: "Update a supplier",
  description:
    "Changes the fields sent. A new name or tax ID removes an approval, after a warning to acknowledge (409), and is refused while the supplier waits for approval (422). Needs supplier:update.",
  middleware: access({ supplier: ["update"] }),
  request: { params: supplierParam, body: json(updateSupplierBody) },
  responses: {
    200: jsonResponse("The supplier", supplierDetailSchema),
    400: invalid,
    403: denied("supplier:update"),
    404: gone,
    ...preflightResponses,
  },
});

const deleteRoute = createRoute({
  method: "delete",
  operationId: "deleteSupplier",
  path: "/{workspaceId}/suppliers/{supplierId}",
  tags: TAGS,
  summary: "Delete a supplier",
  description:
    "Deletes a supplier nothing was ordered or quoted from, with its contacts, addresses, items and files. Others are turned off instead. Needs supplier:delete.",
  middleware: access({ supplier: ["delete"] }),
  request: { params: supplierParam },
  responses: {
    200: jsonResponse("The supplier was deleted", deletedSchema),
    403: denied("supplier:delete"),
    404: gone,
    409: errorResponse(SUPPLIER_IN_USE),
  },
});

const statusRoute = createRoute({
  method: "post",
  operationId: "changeSupplierStatus",
  path: "/{workspaceId}/suppliers/{supplierId}/status",
  tags: TAGS,
  summary: "Move a supplier's status",
  description:
    "Asks for, withdraws, gives or refuses approval, and turns a supplier off or on. With an approval policy for suppliers, submit opens the request on a task in the approval project and approve is refused: the policy decides. Turning a supplier off removes its approval. approve and reject need supplier:approve, the others supplier:update.",
  middleware: access({ supplier: ["read"] }),
  request: { params: supplierParam, body: json(supplierStatusBody) },
  responses: {
    200: jsonResponse("The supplier", supplierDetailSchema),
    403: denied("supplier:update or supplier:approve"),
    404: gone,
    409: errorResponse("The move is not allowed from this status"),
    422: preflightResponses[422],
  },
});

// --- contacts and addresses -------------------------------------------------

const addContactRoute = createRoute({
  method: "post",
  operationId: "addSupplierContact",
  path: "/{workspaceId}/suppliers/{supplierId}/contacts",
  tags: TAGS,
  summary: "Add a supplier contact",
  description:
    "The first contact is the default one; isDefault makes this one the default. Needs supplier:update.",
  middleware: access({ supplier: ["update"] }),
  request: { params: supplierParam, body: json(createContactBody) },
  responses: {
    200: jsonResponse("The contact", supplierContactSchema),
    400: invalid,
    403: denied("supplier:update"),
    404: gone,
  },
});

const updateContactRoute = createRoute({
  method: "patch",
  operationId: "updateSupplierContact",
  path: "/{workspaceId}/suppliers/{supplierId}/contacts/{contactId}",
  tags: TAGS,
  summary: "Update a supplier contact",
  description: "Changes the fields sent. Needs supplier:update.",
  middleware: access({ supplier: ["update"] }),
  request: { params: contactParam, body: json(updateContactBody) },
  responses: {
    200: jsonResponse("The contact", supplierContactSchema),
    400: invalid,
    403: denied("supplier:update"),
    404: errorResponse("Supplier or contact not found"),
  },
});

const deleteContactRoute = createRoute({
  method: "delete",
  operationId: "deleteSupplierContact",
  path: "/{workspaceId}/suppliers/{supplierId}/contacts/{contactId}",
  tags: TAGS,
  summary: "Delete a supplier contact",
  description:
    "Orders already sent keep what was printed on them. Needs supplier:update.",
  middleware: access({ supplier: ["update"] }),
  request: { params: contactParam },
  responses: {
    200: jsonResponse("The contact was deleted", deletedSchema),
    403: denied("supplier:update"),
    404: errorResponse("Supplier or contact not found"),
  },
});

const addLocationRoute = createRoute({
  method: "post",
  operationId: "addSupplierLocation",
  path: "/{workspaceId}/suppliers/{supplierId}/locations",
  tags: TAGS,
  summary: "Add a supplier address",
  description:
    "The first address is the default one; isDefault makes this one the default. Needs supplier:update.",
  middleware: access({ supplier: ["update"] }),
  request: { params: supplierParam, body: json(createLocationBody) },
  responses: {
    200: jsonResponse("The address", supplierLocationSchema),
    400: invalid,
    403: denied("supplier:update"),
    404: gone,
  },
});

const updateLocationRoute = createRoute({
  method: "patch",
  operationId: "updateSupplierLocation",
  path: "/{workspaceId}/suppliers/{supplierId}/locations/{locationId}",
  tags: TAGS,
  summary: "Update a supplier address",
  description: "Changes the fields sent. Needs supplier:update.",
  middleware: access({ supplier: ["update"] }),
  request: { params: locationParam, body: json(updateLocationBody) },
  responses: {
    200: jsonResponse("The address", supplierLocationSchema),
    400: invalid,
    403: denied("supplier:update"),
    404: errorResponse("Supplier or address not found"),
  },
});

const deleteLocationRoute = createRoute({
  method: "delete",
  operationId: "deleteSupplierLocation",
  path: "/{workspaceId}/suppliers/{supplierId}/locations/{locationId}",
  tags: TAGS,
  summary: "Delete a supplier address",
  description:
    "Orders already sent keep what was printed on them. Needs supplier:update.",
  middleware: access({ supplier: ["update"] }),
  request: { params: locationParam },
  responses: {
    200: jsonResponse("The address was deleted", deletedSchema),
    403: denied("supplier:update"),
    404: errorResponse("Supplier or address not found"),
  },
});

// --- supplier items and prices ----------------------------------------------

const listItemsRoute = createRoute({
  method: "get",
  operationId: "listSupplierItems",
  path: "/{workspaceId}/suppliers/{supplierId}/items",
  tags: TAGS,
  summary: "List a supplier's items",
  description:
    "Items this supplier sells, with its part numbers, purchase units and price breaks. unitPrice is null without purchase_order:update or cost:read. Needs supplier:read.",
  middleware: access({ supplier: ["read"] }),
  request: { params: supplierParam, query: listItemsQuery },
  responses: {
    200: jsonResponse("The supplier's items", supplierItemListSchema),
    403: denied("supplier:read"),
    404: gone,
  },
});

const exportItemsRoute = createRoute({
  method: "get",
  operationId: "exportSupplierItems",
  path: "/{workspaceId}/suppliers/{supplierId}/items/export",
  tags: TAGS,
  summary: "Export a supplier's items as CSV",
  description:
    "One line per price break. Without purchase_order:update or cost:read the file has no price columns at all. Needs supplier:read.",
  middleware: access({ supplier: ["read"] }),
  request: { params: supplierParam },
  responses: {
    200: {
      description: "The CSV file",
      content: { "text/csv": { schema: { type: "string" } } },
    },
    403: denied("supplier:read"),
    404: gone,
  },
});

const importItemsRoute = createRoute({
  method: "post",
  operationId: "importSupplierItems",
  path: "/{workspaceId}/suppliers/{supplierId}/items/import",
  tags: TAGS,
  summary: "Import a supplier's items and prices from CSV",
  description:
    "Columns as the supplier's item export, one row per price break; the rows of one item group together and must agree on everything but the price. A row names its item by item_number and item_revision, or by supplier_part_number when that is unique for this supplier. A blank currency is the supplier's own, a blank from_quantity is 1. Items already on the list are left alone unless existing is update; the report lists every difference either way. The whole file is checked first and nothing is written while any row has a problem; dryRun only reports. New and changed prices get the source manual. An import never takes the preferred mark from another supplier and never changes the unit of an item with saved prices. Needs supplier:update and item:read, and purchase_order:update or cost:read to see prices.",
  middleware: [
    workspaceAccess.fromParam(),
    boundedRequestBody(MAX_ITEM_IMPORT_BYTES * 2 + 4096),
    requireWorkspacePermission({ supplier: ["update"], item: ["read"] }),
    requirePurchasingApp(),
  ] as const,
  request: { params: supplierParam, body: json(importSupplierItemsBody) },
  responses: {
    200: jsonResponse(
      "What was, or would be, written",
      supplierItemImportReportSchema,
    ),
    403: denied("supplier:update, item:read or the right to see prices"),
    404: gone,
    413: errorResponse("The file is too large"),
  },
});

const addItemRoute = createRoute({
  method: "post",
  operationId: "addSupplierItem",
  path: "/{workspaceId}/suppliers/{supplierId}/items",
  tags: TAGS,
  summary: "Add an item to a supplier",
  description:
    "Records that this supplier sells an item. Prices are set with the prices route. Needs supplier:update.",
  middleware: access({ supplier: ["update"], item: ["read"] }),
  request: { params: supplierParam, body: json(createSupplierItemBody) },
  responses: {
    200: jsonResponse("The supplier item", supplierItemSchema),
    400: invalid,
    403: denied("supplier:update or item:read"),
    404: gone,
    409: errorResponse("The item is on this supplier's list already"),
  },
});

const updateItemRoute = createRoute({
  method: "patch",
  operationId: "updateSupplierItem",
  path: "/{workspaceId}/suppliers/{supplierId}/items/{supplierItemId}",
  tags: TAGS,
  summary: "Update a supplier item",
  description:
    "Changes the fields sent. Changing the purchase unit warns first (409) when prices are saved, because they are per that unit. Needs supplier:update.",
  middleware: access({ supplier: ["update"] }),
  request: { params: supplierItemParam, body: json(updateSupplierItemBody) },
  responses: {
    200: jsonResponse("The supplier item", supplierItemSchema),
    400: invalid,
    403: denied("supplier:update"),
    404: errorResponse(SUPPLIER_ITEM_NOT_FOUND),
    ...preflightResponses,
  },
});

const deleteItemRoute = createRoute({
  method: "delete",
  operationId: "removeSupplierItem",
  path: "/{workspaceId}/suppliers/{supplierId}/items/{supplierItemId}",
  tags: TAGS,
  summary: "Remove an item from a supplier",
  description:
    "Removes the item and its prices from this supplier. Orders keep their lines. Needs supplier:update.",
  middleware: access({ supplier: ["update"] }),
  request: { params: supplierItemParam },
  responses: {
    200: jsonResponse("The item was removed", deletedSchema),
    403: denied("supplier:update"),
    404: errorResponse(SUPPLIER_ITEM_NOT_FOUND),
  },
});

const setPricesRoute = createRoute({
  method: "put",
  operationId: "setSupplierItemPrices",
  path: "/{workspaceId}/suppliers/{supplierId}/items/{supplierItemId}/prices",
  tags: TAGS,
  summary: "Set a supplier item's prices",
  description:
    "Replaces the price breaks, per purchase unit. Needs supplier:update, and purchase_order:update or cost:read to see prices.",
  middleware: access({ supplier: ["update"] }),
  request: { params: supplierItemParam, body: json(setPricesBody) },
  responses: {
    200: jsonResponse("The supplier item", supplierItemSchema),
    400: invalid,
    403: denied("supplier:update or the right to see prices"),
    404: errorResponse(SUPPLIER_ITEM_NOT_FOUND),
  },
});

const itemSuppliersRoute = createRoute({
  method: "get",
  operationId: "listItemSuppliers",
  path: "/{workspaceId}/supplier-items",
  tags: TAGS,
  summary: "List the suppliers of an item",
  description:
    "Who sells an item, the preferred supplier first, with their part numbers and price breaks. unitPrice is null without purchase_order:update or cost:read. Needs supplier:read.",
  middleware: access({ supplier: ["read"] }),
  request: { params: workspaceParam, query: itemSuppliersQuery },
  responses: {
    200: jsonResponse("The item's suppliers", supplierItemListSchema),
    403: denied("supplier:read"),
  },
});

// --- settings ---------------------------------------------------------------

const getSettingsRoute = createRoute({
  method: "get",
  operationId: "getPurchasingSettings",
  path: "/{workspaceId}/settings",
  tags: TAGS,
  summary: "Get the Purchasing settings",
  description:
    "Receiving tolerance, supplier rules and stages, the projects for requests and approvals, terms and link lifetime. Needs supplier:read.",
  middleware: access({ supplier: ["read"] }),
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The settings", purchasingSettingsSchema),
    403: denied("supplier:read"),
  },
});

const updateSettingsRoute = createRoute({
  method: "patch",
  operationId: "updatePurchasingSettings",
  path: "/{workspaceId}/settings",
  tags: TAGS,
  summary: "Update the Purchasing settings",
  description:
    "Changes the fields sent. A stage left out of supplierStages is cleared from its suppliers unless renamedStages moves them. Needs workspace:manage_settings.",
  middleware: access({ workspace: ["manage_settings"] }),
  request: { params: workspaceParam, body: json(updateSettingsBody) },
  responses: {
    200: jsonResponse("The settings", purchasingSettingsSchema),
    400: invalid,
    403: denied("workspace:manage_settings"),
    404: errorResponse("Project not found"),
  },
});

// --- purchase requests ------------------------------------------------------

const listRequestsRoute = createRoute({
  method: "get",
  operationId: "listPurchaseRequests",
  path: "/{workspaceId}/requests",
  tags: TAGS,
  summary: "List purchase requests",
  description:
    "The tasks of the purchase request project, newest first, with the supplier they name and the order made from them. Requests still in the project's Intake are only counted. Empty when the caller can't see the project. Needs purchase_order:read.",
  middleware: access({ purchase_order: ["read"] }),
  request: { params: workspaceParam, query: listRequestsQuery },
  responses: {
    200: jsonResponse("A page of requests", purchaseRequestListSchema),
    403: denied("purchase_order:read"),
  },
});

const createRequestRoute = createRoute({
  method: "post",
  operationId: "createPurchaseRequest",
  path: "/{workspaceId}/requests",
  tags: TAGS,
  summary: "Create a purchase request",
  description:
    "Creates a normal task in the purchase request project, with its items and supplier linked. Needs purchase_order:read, and task:create in that project.",
  middleware: access({ purchase_order: ["read"] }),
  request: { params: workspaceParam, body: json(createRequestBody) },
  responses: {
    200: jsonResponse("The request", purchaseRequestSchema),
    400: invalid,
    403: denied("purchase_order:read or task:create"),
    ...preflightResponses,
  },
});

const setupRequestsRoute = createRoute({
  method: "post",
  operationId: "setUpPurchaseRequests",
  path: "/{workspaceId}/requests/setup",
  tags: TAGS,
  summary: "Create the purchase request project",
  description:
    "Creates a project from the Procurement template, with its statuses, fields and a request form that stays closed until someone opens it, and makes it the purchase request project. Answers the current one when it is set already. Needs workspace:manage_settings and project:create.",
  middleware: access({
    workspace: ["manage_settings"],
    project: ["create"],
  }),
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The project", requestProjectSchema),
    403: denied("workspace:manage_settings or project:create"),
    409: errorResponse("No free project key"),
  },
});

const getRequestRoute = createRoute({
  method: "get",
  operationId: "getPurchaseRequest",
  path: "/{workspaceId}/requests/{taskId}",
  tags: TAGS,
  summary: "Get a purchase request",
  description:
    "A request with the items to buy and a supplier to suggest: the linked one, the one typed in the form, or the items' preferred supplier. Needs purchase_order:read.",
  middleware: access({ purchase_order: ["read"] }),
  request: { params: requestParam },
  responses: {
    200: jsonResponse("The request", purchaseRequestDetailSchema),
    403: denied("purchase_order:read"),
    404: errorResponse(REQUEST_NOT_FOUND),
  },
});

const orderRequestRoute = createRoute({
  method: "post",
  operationId: "createOrderFromRequest",
  path: "/{workspaceId}/requests/{taskId}/purchase-order",
  tags: TAGS,
  summary: "Create a purchase order from a request",
  description:
    "Makes a draft order with a line per item on the request, priced from the supplier's price list, and links it to the task. A request makes one order: a second is refused (409) until the first is cancelled or deleted. Refused (422) while the request's approval is open or after it was rejected. Needs purchase_order:create.",
  middleware: access({ purchase_order: ["create"] }),
  request: { params: requestParam, body: json(orderFromRequestBody) },
  responses: {
    200: jsonResponse("The new order", createdOrderSchema),
    400: invalid,
    403: denied("purchase_order:create"),
    404: errorResponse("Purchase request or supplier not found"),
    409: errorResponse("The request is ordered already"),
    422: preflightResponses[422],
  },
});

/** The supplier as the caller sees it, after catching up its approval. */
async function detailFor(c: Context, workspaceId: string, supplierId: string) {
  await settleSupplierApproval(workspaceId, supplierId);
  const can = (permission: Record<string, string[]>) =>
    hasWorkspacePermission(c, permission);
  return supplierDetail(workspaceId, supplierId, {
    hiddenProjectIds: await requestHiddenProjectIds(c),
    can: {
      update: await can({ supplier: ["update"] }),
      approve: await can({ supplier: ["approve"] }),
      delete: await can({ supplier: ["delete"] }),
      readOrders: await can({ purchase_order: ["read"] }),
    },
  });
}

/** Settings with their projects named, when the caller may see them. */
async function settingsFor(
  c: Context,
  workspaceId: string,
  settings: PurchasingSettings,
) {
  const hidden = await requestHiddenProjectIds(c);
  const named = async (projectId: string | null) =>
    projectId && hidden.includes(projectId)
      ? null
      : await liveProject(db, workspaceId, projectId);
  return {
    ...settings,
    requestProject: await named(settings.requestProjectId),
    approvalProject: await named(settings.approvalProjectId),
  };
}

const supplier = apiRouter<Variables>()
  .openapi(listRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    return c.json(await listSuppliers(workspaceId, c.req.valid("query")), 200);
  })
  .openapi(createSupplierRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const { acknowledgedWarnings, ...fields } = c.req.valid("json");
    const row = await createSupplier({
      workspaceId,
      userId: c.get("userId"),
      fields,
      acknowledgedWarnings,
    });
    return c.json(await detailFor(c, workspaceId, row.id), 200);
  })
  .openapi(importRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    return c.json(
      await importSuppliers({
        workspaceId,
        userId: c.get("userId"),
        ...c.req.valid("json"),
      }),
      200,
    );
  })
  .openapi(getRoute, async (c) => {
    const { workspaceId, supplierId } = c.req.valid("param");
    return c.json(await detailFor(c, workspaceId, supplierId), 200);
  })
  .openapi(updateRoute, async (c) => {
    const { workspaceId, supplierId } = c.req.valid("param");
    const { acknowledgedWarnings, ...fields } = c.req.valid("json");
    await updateSupplier({
      workspaceId,
      supplierId,
      userId: c.get("userId"),
      fields,
      acknowledgedWarnings,
    });
    return c.json(await detailFor(c, workspaceId, supplierId), 200);
  })
  .openapi(deleteRoute, async (c) => {
    const { workspaceId, supplierId } = c.req.valid("param");
    const userId = c.get("userId");
    return c.json(
      await deleteSupplier({ workspaceId, supplierId, userId }),
      200,
    );
  })
  .openapi(statusRoute, async (c) => {
    const { workspaceId, supplierId } = c.req.valid("param");
    const { action, note } = c.req.valid("json");
    const decides = action === "approve" || action === "reject";
    if (
      !(await hasWorkspacePermission(c, {
        supplier: [decides ? "approve" : "update"],
      }))
    ) {
      throw new HTTPException(403, { message: "Insufficient permissions" });
    }
    await moveSupplier(c, {
      workspaceId,
      supplierId,
      userId: c.get("userId"),
      action,
      note,
    });
    return c.json(await detailFor(c, workspaceId, supplierId), 200);
  })
  .openapi(addContactRoute, async (c) => {
    const ref = { ...c.req.valid("param"), userId: c.get("userId") };
    return c.json(await addContact(ref, c.req.valid("json")), 200);
  })
  .openapi(updateContactRoute, async (c) => {
    const ref = { ...c.req.valid("param"), userId: c.get("userId") };
    return c.json(await updateContact(ref, c.req.valid("json")), 200);
  })
  .openapi(deleteContactRoute, async (c) => {
    const { contactId, ...params } = c.req.valid("param");
    return c.json(
      await removeContact({ ...params, userId: c.get("userId") }, contactId),
      200,
    );
  })
  .openapi(addLocationRoute, async (c) => {
    const ref = { ...c.req.valid("param"), userId: c.get("userId") };
    return c.json(await addLocation(ref, c.req.valid("json")), 200);
  })
  .openapi(updateLocationRoute, async (c) => {
    const ref = { ...c.req.valid("param"), userId: c.get("userId") };
    return c.json(await updateLocation(ref, c.req.valid("json")), 200);
  })
  .openapi(deleteLocationRoute, async (c) => {
    const { locationId, ...params } = c.req.valid("param");
    return c.json(
      await removeLocation({ ...params, userId: c.get("userId") }, locationId),
      200,
    );
  })
  .openapi(listItemsRoute, async (c) => {
    const { workspaceId, supplierId } = c.req.valid("param");
    await loadSupplier(db, workspaceId, supplierId);
    return c.json(
      await listSupplierItems(
        workspaceId,
        { ...c.req.valid("query"), supplierId },
        await maySeePrices(c),
      ),
      200,
    );
  })
  .openapi(exportItemsRoute, async (c) => {
    const { workspaceId, supplierId } = c.req.valid("param");
    const { csv, rows, supplier } = await exportSupplierItems(
      workspaceId,
      supplierId,
      await maySeePrices(c),
    );
    await publishEvent("record.list_exported", {
      workspaceId,
      recordType: "supplier_item",
      userId: c.get("userId"),
      rows,
    });
    const date = new Date().toISOString().slice(0, 10);
    const name = supplier.number.replace(/[^A-Za-z0-9_-]+/g, "-");
    return new Response(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${name}-items-${date}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  })
  .openapi(importItemsRoute, async (c) => {
    // Its report tells which prices differ, so even a dry run needs them.
    if (!(await maySeePrices(c))) {
      throw new HTTPException(403, {
        message: "You can't see purchase prices, so you can't change them",
      });
    }
    return c.json(
      await importSupplierItems({
        ...c.req.valid("param"),
        ...c.req.valid("json"),
        userId: c.get("userId"),
      }),
      200,
    );
  })
  .openapi(addItemRoute, async (c) => {
    const ref = { ...c.req.valid("param"), userId: c.get("userId") };
    return c.json(
      await addSupplierItem(ref, c.req.valid("json"), await maySeePrices(c)),
      200,
    );
  })
  .openapi(updateItemRoute, async (c) => {
    const ref = { ...c.req.valid("param"), userId: c.get("userId") };
    const { acknowledgedWarnings, ...fields } = c.req.valid("json");
    return c.json(
      await updateSupplierItem(ref, fields, {
        showPrices: await maySeePrices(c),
        acknowledgedWarnings,
      }),
      200,
    );
  })
  .openapi(deleteItemRoute, async (c) => {
    const ref = { ...c.req.valid("param"), userId: c.get("userId") };
    return c.json(await removeSupplierItem(ref), 200);
  })
  .openapi(setPricesRoute, async (c) => {
    if (!(await maySeePrices(c))) {
      throw new HTTPException(403, {
        message: "You can't see purchase prices, so you can't change them",
      });
    }
    const ref = { ...c.req.valid("param"), userId: c.get("userId") };
    return c.json(
      await setSupplierItemPrices(ref, c.req.valid("json").prices),
      200,
    );
  })
  .openapi(itemSuppliersRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    return c.json(
      await listSupplierItems(
        workspaceId,
        c.req.valid("query"),
        await maySeePrices(c),
      ),
      200,
    );
  })
  .openapi(getSettingsRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const settings = await loadPurchasingSettings(db, workspaceId);
    return c.json(await settingsFor(c, workspaceId, settings), 200);
  })
  .openapi(updateSettingsRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const settings = await updatePurchasingSettings({
      workspaceId,
      userId: c.get("userId"),
      patch: c.req.valid("json"),
    });
    return c.json(await settingsFor(c, workspaceId, settings), 200);
  })
  .openapi(listRequestsRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    return c.json(
      await listRequests(workspaceId, c.req.valid("query"), {
        hiddenProjectIds: await requestHiddenProjectIds(c),
        readIntake: await hasWorkspacePermission(c, { intake: ["read"] }),
      }),
      200,
    );
  })
  .openapi(createRequestRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const hidden = await requestHiddenProjectIds(c);
    return c.json(
      await createRequest(
        c,
        { workspaceId, userId: c.get("userId"), hidden },
        c.req.valid("json"),
      ),
      200,
    );
  })
  .openapi(setupRequestsRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    return c.json(
      await createRequestProject(c, { workspaceId, userId: c.get("userId") }),
      200,
    );
  })
  .openapi(getRequestRoute, async (c) => {
    const { workspaceId, taskId } = c.req.valid("param");
    const hidden = await requestHiddenProjectIds(c);
    return c.json(await requestDetail(workspaceId, taskId, hidden), 200);
  })
  .openapi(orderRequestRoute, async (c) => {
    const { workspaceId, taskId } = c.req.valid("param");
    return c.json(
      await orderFromRequest({
        workspaceId,
        taskId,
        userId: c.get("userId"),
        hidden: await requestHiddenProjectIds(c),
        ...c.req.valid("json"),
      }),
      200,
    );
  })
  // Supplier portal accounts and the portal switch (supplier-portal/).
  .route("/", supplierPortal)
  // The processes a supplier does (outside-work/).
  .route("/", supplierProcesses)
  // How the supplier did: deliveries, quality and prices (performance.ts).
  .route("/", supplierPerformanceRoutes);

export default supplier;

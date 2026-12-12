import type { Context } from "hono";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { recordImportReportSchema } from "../record-import";
import { requireServiceApp } from "../service/platform";
import { boundedRequestBody } from "../utils/bounded-request-body";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { dropUnitAsset, giveUnitAsset } from "./asset";
import { importUnits } from "./csv";
import { hasUnits, listUnits, unitDetail, unitReader } from "./queries";
import {
  deletedUnitSchema,
  unitDetailSchema,
  unitListSchema,
} from "./response";
import {
  createUnitBody,
  importUnitsBody,
  listUnitsQuery,
  moveUnitBody,
  unitAssetBody,
  unitParam,
  unitStatusBody,
  updateUnitBody,
  workspaceParam,
} from "./schema";
import { UNIT_NOT_FOUND } from "./service";
import { MAX_IMPORT_BYTES } from "./types";
import {
  changeUnitStatus,
  createUnit,
  deleteUnit,
  moveUnit,
  updateUnit,
} from "./units";
import "./records";

// Products at customers. Mounted at /service. Paths: /{workspaceId}/units….
// Every route needs the Service app on (403 APP_DISABLED otherwise) and a
// service_unit permission. Holds no prices.

const TAGS = ["Service"];
const APP_OFF = "the Service app is off in this workspace";

type Variables = BaseVariables & { workspaceId: string };

const access = (permission: Record<string, string[]>) =>
  [
    workspaceAccess.fromParam(),
    requireWorkspacePermission(permission),
    requireServiceApp(),
  ] as const;
const READ = access({ service_unit: ["read"] });
const CREATE = access({ service_unit: ["create"] });
const UPDATE = access({ service_unit: ["read", "update"] });

const body = <Schema>(schema: Schema) => ({
  required: true,
  content: { "application/json": { schema } },
});
const denied = (permission: string) =>
  errorResponse(`No workspace access, missing ${permission}, or ${APP_OFF}`);
const detail = jsonResponse("The unit", unitDetailSchema);
const gone = errorResponse(UNIT_NOT_FOUND);
const taken = errorResponse(
  "The item has a unit with this serial number already",
);

const listRoute = createRoute({
  method: "get",
  operationId: "listServiceUnits",
  path: "/{workspaceId}/units",
  tags: TAGS,
  summary: "List customer units",
  description:
    "Products at customers, newest first, with whether labour and parts are in warranty today (the workspace's day). Filters: text, customer, item, status and warranty. Needs service_unit:read.",
  middleware: [...READ] as const,
  request: { params: workspaceParam, query: listUnitsQuery },
  responses: {
    200: jsonResponse("A page of units", unitListSchema),
    400: errorResponse("An invalid filter or cursor"),
    403: denied("service_unit:read"),
  },
});

const createUnitRoute = createRoute({
  method: "post",
  operationId: "createServiceUnit",
  path: "/{workspaceId}/units",
  tags: TAGS,
  summary: "Register a customer unit",
  description:
    "Adds a product a customer has. With a day shipped, the warranty is worked out from the Service settings unless it is sent. Needs service_unit:create.",
  middleware: [...CREATE] as const,
  request: { params: workspaceParam, body: body(createUnitBody) },
  responses: {
    201: detail,
    400: errorResponse("An invalid field, item or address"),
    403: denied("service_unit:create"),
    404: errorResponse("Customer not found"),
    409: taken,
  },
});

const importRoute = createRoute({
  method: "post",
  operationId: "importServiceUnits",
  path: "/{workspaceId}/units/import",
  tags: TAGS,
  summary: "Import customer units from CSV",
  description:
    "Columns as the list export; customer_number or customer is needed. Units that are there already are left as they are. The whole file is checked first and nothing is written while any row has a problem; dryRun only reports. Needs service_unit:create.",
  middleware: [
    workspaceAccess.fromParam(),
    boundedRequestBody(MAX_IMPORT_BYTES * 2 + 4096),
    requireWorkspacePermission({ service_unit: ["create"] }),
    requireServiceApp(),
  ] as const,
  request: { params: workspaceParam, body: body(importUnitsBody) },
  responses: {
    200: jsonResponse(
      "What was, or would be, written",
      recordImportReportSchema,
    ),
    403: denied("service_unit:create"),
    413: errorResponse("The file is too large"),
  },
});

const getRoute = createRoute({
  method: "get",
  operationId: "getServiceUnit",
  path: "/{workspaceId}/units/{unitId}",
  tags: TAGS,
  summary: "Get a customer unit",
  description:
    "One unit with its warranty today, its asset, and its service jobs, returns and shipments, each only for callers who may read them. Needs service_unit:read.",
  middleware: [...READ] as const,
  request: { params: unitParam },
  responses: { 200: detail, 403: denied("service_unit:read"), 404: gone },
});

const updateRoute = createRoute({
  method: "patch",
  operationId: "updateServiceUnit",
  path: "/{workspaceId}/units/{unitId}",
  tags: TAGS,
  summary: "Change a customer unit",
  description:
    "Changes the fields sent; null clears one. The customer changes with move. Needs service_unit:update.",
  middleware: [...UPDATE] as const,
  request: { params: unitParam, body: body(updateUnitBody) },
  responses: {
    200: detail,
    400: errorResponse("An invalid field, item or address"),
    403: denied("service_unit:update"),
    404: gone,
    409: taken,
  },
});

const moveRoute = createRoute({
  method: "post",
  operationId: "moveServiceUnit",
  path: "/{workspaceId}/units/{unitId}/move",
  tags: TAGS,
  summary: "Give a unit to another customer",
  description:
    "Its jobs, returns and files stay with it, and its history says who had it. The warranty goes on, or starts again. Needs service_unit:update.",
  middleware: [...UPDATE] as const,
  request: { params: unitParam, body: body(moveUnitBody) },
  responses: {
    200: detail,
    400: errorResponse("The same customer, or an address of another one"),
    403: denied("service_unit:update"),
    404: errorResponse("Unit or customer not found"),
    409: errorResponse("The unit is retired"),
  },
});

const statusRoute = createRoute({
  method: "post",
  operationId: "changeServiceUnitStatus",
  path: "/{workspaceId}/units/{unitId}/status",
  tags: TAGS,
  summary: "Retire a unit, or put it back in service",
  description:
    "Returns and service jobs move it to the depot and back by themselves. Retiring needs a reason. Needs service_unit:update.",
  middleware: [...UPDATE] as const,
  request: { params: unitParam, body: body(unitStatusBody) },
  responses: {
    200: detail,
    400: errorResponse("No reason"),
    403: denied("service_unit:update"),
    404: gone,
  },
});

const assetRoute = createRoute({
  method: "post",
  operationId: "createServiceUnitAsset",
  path: "/{workspaceId}/units/{unitId}/asset",
  tags: TAGS,
  summary: "Give a unit an asset",
  description:
    "Adds it to the asset register, so it can have a printed label with a QR code and a way to report a problem; or links an asset that is there. The register never names the customer. Needs service_unit:update, and asset:create for a new asset (asset:read for one that is there).",
  middleware: [...UPDATE] as const,
  request: { params: unitParam, body: body(unitAssetBody) },
  responses: {
    200: detail,
    400: errorResponse("An invalid code, or a location"),
    403: denied("service_unit:update or asset:create"),
    404: errorResponse("Unit or asset not found"),
    409: errorResponse(
      "The unit has an asset, or the code or asset is in use already",
    ),
  },
});

const dropAssetRoute = createRoute({
  method: "delete",
  operationId: "removeServiceUnitAsset",
  path: "/{workspaceId}/units/{unitId}/asset",
  tags: TAGS,
  summary: "Take the asset off a unit",
  description: "The asset stays in the register. Needs service_unit:update.",
  middleware: [...UPDATE] as const,
  request: { params: unitParam },
  responses: { 200: detail, 403: denied("service_unit:update"), 404: gone },
});

const deleteRoute = createRoute({
  method: "delete",
  operationId: "deleteServiceUnit",
  path: "/{workspaceId}/units/{unitId}",
  tags: TAGS,
  summary: "Delete a customer unit",
  description:
    "Only a unit without service jobs and returns, with its files and history; others are retired. Needs service_unit:delete.",
  middleware: [...access({ service_unit: ["delete"] })] as const,
  request: { params: unitParam },
  responses: {
    200: jsonResponse("The unit was deleted", deletedUnitSchema),
    403: denied("service_unit:delete"),
    404: gone,
    409: errorResponse("The unit has service jobs or returns"),
  },
});

const who = (c: Context) => ({
  workspaceId: c.get("workspaceId") as string,
  userId: c.get("userId") as string,
});
const read = async (c: Context, unitId: string) =>
  unitDetail(await unitReader(c), unitId);

const units = apiRouter<Variables>()
  .openapi(listRoute, async (c) => {
    const { workspaceId } = who(c);
    const page = await listUnits(workspaceId, c.req.valid("query"));
    return c.json(
      {
        ...page,
        hasAny: page.units.length > 0 || (await hasUnits(workspaceId)),
      },
      200,
    );
  })
  .openapi(createUnitRoute, async (c) => {
    const unitId = await createUnit({ ...c.req.valid("json"), ...who(c) });
    return c.json(await read(c, unitId), 201);
  })
  .openapi(importRoute, async (c) =>
    c.json(await importUnits({ ...c.req.valid("json"), ...who(c) }), 200),
  )
  .openapi(getRoute, async (c) =>
    c.json(await read(c, c.req.valid("param").unitId), 200),
  )
  .openapi(updateRoute, async (c) => {
    const { unitId } = c.req.valid("param");
    await updateUnit({ ...who(c), unitId }, c.req.valid("json"));
    return c.json(await read(c, unitId), 200);
  })
  .openapi(moveRoute, async (c) => {
    const { unitId } = c.req.valid("param");
    await moveUnit({ ...who(c), unitId }, c.req.valid("json"));
    return c.json(await read(c, unitId), 200);
  })
  .openapi(statusRoute, async (c) => {
    const { unitId } = c.req.valid("param");
    await changeUnitStatus({ ...who(c), unitId }, c.req.valid("json"));
    return c.json(await read(c, unitId), 200);
  })
  .openapi(assetRoute, async (c) => {
    const { unitId } = c.req.valid("param");
    const { userId } = who(c);
    await giveUnitAsset(
      await unitReader(c),
      { userId, unitId },
      c.req.valid("json"),
    );
    return c.json(await read(c, unitId), 200);
  })
  .openapi(dropAssetRoute, async (c) => {
    const { unitId } = c.req.valid("param");
    const { workspaceId, userId } = who(c);
    await dropUnitAsset(workspaceId, { userId, unitId });
    return c.json(await read(c, unitId), 200);
  })
  .openapi(deleteRoute, async (c) => {
    const { unitId } = c.req.valid("param");
    await deleteUnit({ ...who(c), unitId });
    return c.json({ id: unitId }, 200);
  });

export default units;

import type { Context } from "hono";
import {
  HANDLING_UNIT_KINDS,
  HANDLING_UNIT_STATUSES,
} from "../database/schema";
import { requireInventoryApp } from "../inventory/platform";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
  nullableResponseTimestamp,
  responseTimestamp,
  z,
} from "../openapi";
import { runWrite } from "../rfq/run";
import {
  acknowledgedWarningsField,
  preflightResponses,
} from "../utils/posting";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import "./records";
import { INPUT_DAY_MESSAGE, isInputDay } from "../utils/calendar-date";
import {
  createUnit,
  deleteUnit,
  getUnit,
  getUnitSettings,
  listUnits,
  moveUnit,
  nestUnit,
  packUnit,
  setUnitShipment,
  setUnitStatus,
  unitsForShipment,
  unpackUnit,
  updateUnit,
  updateUnitSettings,
} from "./service";
import { HANDLING_UNIT_NOT_FOUND } from "./types";

// Handling units (tag "Handling units"), mounted on /inventory. Reading
// needs stock:read; packing, closing, nesting, moving and putting a unit on
// a shipment stock:move; the SSCC company prefix workspace:manage_settings.
// All behind the Inventory app. No cost or price travels here.

const TAGS = ["Handling units"];
type Variables = BaseVariables & { workspaceId: string };

const id = z.string().min(1).max(64);
const decimal = z
  .string()
  .trim()
  .regex(/^\d{1,12}(\.\d{1,6})?$/, "A decimal number above zero");
const workspaceParam = z.object({ workspaceId: z.string() });
const unitParam = z.object({ workspaceId: z.string(), unitId: id });
const contentParam = unitParam.extend({ contentId: id });

const kind = z.enum(HANDLING_UNIT_KINDS);
const note = z.string().trim().max(500).nullable().optional();

const createBody = z
  .object({
    kind,
    siteId: id.nullable().optional(),
    binId: id.nullable().optional().openapi({
      description:
        "Where it is packed; left out with parentId: the outer unit's",
    }),
    parentId: id.nullable().optional().openapi({
      description: "An open outer unit to pack this one into",
    }),
    note,
  })
  .openapi("CreateHandlingUnit");
const updateBody = z
  .object({ kind: kind.optional(), note })
  .openapi("UpdateHandlingUnit");
const packBody = z
  .object({
    itemId: id,
    lotId: id.nullable().optional(),
    quantity: decimal.openapi({ description: "In the item's own unit" }),
  })
  .openapi("PackHandlingUnit");
const unpackBody = z
  .object({
    quantity: decimal.nullable().optional().openapi({
      description: "Left out: the whole line",
    }),
  })
  .openapi("UnpackHandlingUnit");
const statusBody = z
  .object({ status: z.enum(HANDLING_UNIT_STATUSES) })
  .openapi("HandlingUnitStatusChange");
const nestBody = z
  .object({
    parentId: id.nullable().openapi({ description: "null takes it out" }),
  })
  .openapi("NestHandlingUnit");
const moveBody = z
  .object({
    toBinId: id,
    postingDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, INPUT_DAY_MESSAGE)
      .refine(isInputDay, INPUT_DAY_MESSAGE)
      .nullable()
      .optional(),
    acknowledgedWarnings: acknowledgedWarningsField,
    idempotencyKey: z.string().min(8).max(200).optional(),
  })
  .openapi("MoveHandlingUnit");
const shipmentBody = z
  .object({
    documentId: id.nullable().openapi({
      description: "A shipment of the unit's site; null takes it off",
    }),
  })
  .openapi("HandlingUnitShipment");
const settingsBody = z
  .object({
    companyPrefix: z.string().trim().max(12).nullable().openapi({
      description:
        "The GS1 company prefix, 6 to 12 digits; null uses 0000000 (numbers for in-house use)",
    }),
  })
  .openapi("UpdateHandlingUnitSettings");
const listQuery = z.object({
  siteId: id.optional(),
  view: z.enum(["packing", "closed", "shipped", "all"]).optional(),
  q: z.string().trim().max(100).optional(),
  documentId: id.optional().openapi({ description: "Units on one shipment" }),
  topLevel: z
    .enum(["true", "false"])
    .optional()
    .transform((value) => value === "true"),
  outerFor: id.optional().openapi({
    description:
      "Only the open units this unit can go inside: at the same bin, and neither itself nor a unit inside it",
  }),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});
const forShipmentQuery = z.object({
  siteId: id,
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});

const summarySchema = z
  .object({
    id: z.string(),
    number: z.string().openapi({ description: "An 18-digit SSCC" }),
    kind,
    status: z.enum(["open", "closed", "shipped"]),
    siteId: z.string(),
    siteName: z.string(),
    binId: z.string().nullable(),
    binCode: z.string().nullable(),
    parentId: z.string().nullable(),
    parentNumber: z.string().nullable(),
    shipment: z
      .object({ id: z.string(), number: z.string(), status: z.string() })
      .nullable(),
    lineCount: z.number().int(),
    childCount: z.number().int(),
    note: z.string().nullable(),
    closedAt: nullableResponseTimestamp,
    createdAt: responseTimestamp,
  })
  .openapi("HandlingUnitSummary");
const listSchema = z
  .object({ units: z.array(summarySchema), hasMore: z.boolean() })
  .openapi("HandlingUnitList");
const unitSchema = summarySchema
  .extend({
    contents: z.array(
      z.object({
        id: z.string(),
        itemId: z.string(),
        itemNumber: z.string(),
        itemName: z.string(),
        unitCode: z.string().nullable(),
        lotId: z.string().nullable(),
        lotNumber: z.string().nullable(),
        quantity: z.string(),
      }),
    ),
    children: z.array(summarySchema),
  })
  .openapi("HandlingUnit");
const settingsSchema = z
  .object({ companyPrefix: z.string().nullable(), nextSerial: z.number() })
  .openapi("HandlingUnitSettings");
const movedSchema = z
  .object({ documentId: z.string().nullable(), number: z.string().nullable() })
  .openapi("HandlingUnitMove");

const READ = { stock: ["read"] };
const MOVE = { stock: ["move"] };
const SET_UP = { workspace: ["manage_settings"] };
const access = (permission: Record<string, string[]>) => [
  workspaceAccess.fromParam(),
  requireWorkspacePermission(permission),
  requireInventoryApp(),
];
const json = <Schema>(schema: Schema) => ({
  required: true,
  content: { "application/json": { schema } },
});
const denied = (right: string) =>
  errorResponse(`Missing ${right}, or the Inventory app is off`);
const gone = errorResponse(HANDLING_UNIT_NOT_FOUND);
const invalid = errorResponse("An invalid field");
const notNow = errorResponse("The unit's state doesn't allow this now");
const one = jsonResponse("The unit", unitSchema);

const listRoute = createRoute({
  method: "get",
  path: "/{workspaceId}/units",
  operationId: "listHandlingUnits",
  tags: TAGS,
  summary: "List handling units",
  description: "Newest first. Needs stock:read.",
  middleware: access(READ),
  request: { params: workspaceParam, query: listQuery },
  responses: {
    200: jsonResponse("The units", listSchema),
    403: denied("stock:read"),
    404: errorResponse("The unit of outerFor was not found"),
  },
});

const forShipmentRoute = createRoute({
  method: "get",
  path: "/{workspaceId}/units/for-shipment",
  operationId: "listHandlingUnitsForShipment",
  tags: TAGS,
  summary: "Units ready for a shipment",
  description:
    "Closed outer units of a site that are on no shipment, newest first. Needs stock:read.",
  middleware: access(READ),
  request: { params: workspaceParam, query: forShipmentQuery },
  responses: {
    200: jsonResponse("The units", listSchema),
    403: denied("stock:read"),
  },
});

const settingsRoute = createRoute({
  method: "get",
  path: "/{workspaceId}/units/settings",
  operationId: "getHandlingUnitSettings",
  tags: TAGS,
  summary: "Handling unit numbering",
  description: "The SSCC company prefix. Needs stock:read.",
  middleware: access(READ),
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The settings", settingsSchema),
    403: denied("stock:read"),
  },
});

const updateSettingsRoute = createRoute({
  method: "put",
  path: "/{workspaceId}/units/settings",
  operationId: "updateHandlingUnitSettings",
  tags: TAGS,
  summary: "Change handling unit numbering",
  description:
    "Sets the SSCC company prefix new units are numbered with. Needs workspace:manage_settings.",
  middleware: access(SET_UP),
  request: { params: workspaceParam, body: json(settingsBody) },
  responses: {
    200: jsonResponse("The settings", settingsSchema),
    400: invalid,
    403: denied("workspace:manage_settings"),
  },
});

const createUnitRoute = createRoute({
  method: "post",
  path: "/{workspaceId}/units",
  operationId: "createHandlingUnit",
  tags: TAGS,
  summary: "Start a handling unit",
  description:
    "An open box or pallet at a bin, numbered with the next SSCC; inside an open outer unit when parentId is sent. Needs stock:move.",
  middleware: access(MOVE),
  request: { params: workspaceParam, body: json(createBody) },
  responses: {
    201: one,
    400: invalid,
    403: denied("stock:move"),
    404: gone,
    409: notNow,
  },
});

const getUnitRoute = createRoute({
  method: "get",
  path: "/{workspaceId}/units/{unitId}",
  operationId: "getHandlingUnit",
  tags: TAGS,
  summary: "Get a handling unit",
  description: "With its contents and the units inside. Needs stock:read.",
  middleware: access(READ),
  request: { params: unitParam },
  responses: { 200: one, 403: denied("stock:read"), 404: gone },
});

const updateUnitRoute = createRoute({
  method: "patch",
  path: "/{workspaceId}/units/{unitId}",
  operationId: "updateHandlingUnit",
  tags: TAGS,
  summary: "Change a handling unit",
  description: "Its type and note. Needs stock:move.",
  middleware: access(MOVE),
  request: { params: unitParam, body: json(updateBody) },
  responses: {
    200: one,
    400: invalid,
    403: denied("stock:move"),
    404: gone,
    409: notNow,
  },
});

const deleteUnitRoute = createRoute({
  method: "delete",
  path: "/{workspaceId}/units/{unitId}",
  operationId: "deleteHandlingUnit",
  tags: TAGS,
  summary: "Delete a handling unit",
  description:
    "Its contents stay in stock where they are; units inside come out. Refused while it is on a shipment. Needs stock:move.",
  middleware: access(MOVE),
  request: { params: unitParam },
  responses: {
    204: { description: "Deleted" },
    403: denied("stock:move"),
    404: gone,
    409: notNow,
  },
});

const packRoute = createRoute({
  method: "post",
  path: "/{workspaceId}/units/{unitId}/contents",
  operationId: "packHandlingUnit",
  tags: TAGS,
  summary: "Pack stock into a unit",
  description:
    "Stock at the unit's bin that no other unit holds; nothing moves (422 when there is not enough). Needs stock:move.",
  middleware: access(MOVE),
  request: { params: unitParam, body: json(packBody) },
  responses: {
    200: one,
    400: invalid,
    403: denied("stock:move"),
    404: gone,
    409: notNow,
    422: errorResponse("Not enough unpacked stock at the bin"),
  },
});

const unpackRoute = createRoute({
  method: "post",
  path: "/{workspaceId}/units/{unitId}/contents/{contentId}/unpack",
  operationId: "unpackHandlingUnit",
  tags: TAGS,
  summary: "Take stock out of a unit",
  description: "All of a line or part of it. Needs stock:move.",
  middleware: access(MOVE),
  request: { params: contentParam, body: json(unpackBody) },
  responses: {
    200: one,
    400: invalid,
    403: denied("stock:move"),
    404: gone,
    409: notNow,
  },
});

const statusRoute = createRoute({
  method: "post",
  path: "/{workspaceId}/units/{unitId}/status",
  operationId: "setHandlingUnitStatus",
  tags: TAGS,
  summary: "Close or reopen a unit",
  description:
    "A closed unit takes no more packing and may go on a shipment. Needs stock:move.",
  middleware: access(MOVE),
  request: { params: unitParam, body: json(statusBody) },
  responses: {
    200: one,
    403: denied("stock:move"),
    404: gone,
    409: notNow,
  },
});

const nestRoute = createRoute({
  method: "post",
  path: "/{workspaceId}/units/{unitId}/parent",
  operationId: "nestHandlingUnit",
  tags: TAGS,
  summary: "Put a unit inside another",
  description:
    "Into an open unit at the same bin, at most 5 deep, or out of it (null). Needs stock:move.",
  middleware: access(MOVE),
  request: { params: unitParam, body: json(nestBody) },
  responses: {
    200: one,
    400: invalid,
    403: denied("stock:move"),
    404: gone,
    409: notNow,
  },
});

const moveRoute = createRoute({
  method: "post",
  path: "/{workspaceId}/units/{unitId}/move",
  operationId: "moveHandlingUnit",
  tags: TAGS,
  summary: "Move a unit to another bin",
  description:
    "An outer unit and everything inside it, as one transfer through Inventory. Undo it by moving the unit back. Needs stock:move.",
  middleware: access(MOVE),
  request: { params: unitParam, body: json(moveBody) },
  responses: {
    200: jsonResponse("The transfer", movedSchema),
    400: invalid,
    403: denied("stock:move"),
    404: gone,
    ...preflightResponses,
  },
});

const shipmentRoute = createRoute({
  method: "post",
  path: "/{workspaceId}/units/{unitId}/shipment",
  operationId: "setHandlingUnitShipment",
  tags: TAGS,
  summary: "Put a unit on a shipment",
  description:
    "A closed outer unit goes on a shipment of its site with the units inside, or comes off it (null). It reads as shipped once the shipment is posted. Needs stock:move.",
  middleware: access(MOVE),
  request: { params: unitParam, body: json(shipmentBody) },
  responses: {
    200: one,
    403: denied("stock:move"),
    404: gone,
    409: notNow,
  },
});

const actor = (c: Context<{ Variables: Variables }>) => ({
  workspaceId: c.get("workspaceId"),
  userId: c.get("userId") as string,
});

const handlingUnitRoutes = apiRouter<Variables>()
  .openapi(listRoute, async (c) =>
    c.json(await listUnits(c.get("workspaceId"), c.req.valid("query")), 200),
  )
  .openapi(forShipmentRoute, async (c) => {
    const { siteId, ...page } = c.req.valid("query");
    return c.json(
      await unitsForShipment(c.get("workspaceId"), siteId, page),
      200,
    );
  })
  .openapi(settingsRoute, async (c) =>
    c.json(await getUnitSettings(c.get("workspaceId")), 200),
  )
  .openapi(updateSettingsRoute, async (c) => {
    const body = c.req.valid("json");
    const saved = await runWrite(
      "Changing handling unit numbering",
      (context) => updateUnitSettings(context, { ...actor(c), ...body }),
    );
    return c.json(saved, 200);
  })
  .openapi(createUnitRoute, async (c) => {
    const body = c.req.valid("json");
    const unit = await runWrite("Starting a handling unit", (context) =>
      createUnit(context, { ...actor(c), ...body }),
    );
    return c.json(await getUnit(c.get("workspaceId"), unit.id), 201);
  })
  .openapi(getUnitRoute, async (c) =>
    c.json(
      await getUnit(c.get("workspaceId"), c.req.valid("param").unitId),
      200,
    ),
  )
  .openapi(updateUnitRoute, async (c) => {
    const { unitId } = c.req.valid("param");
    await runWrite("Changing a handling unit", (context) =>
      updateUnit(context, { ...actor(c), unitId, ...c.req.valid("json") }),
    );
    return c.json(await getUnit(c.get("workspaceId"), unitId), 200);
  })
  .openapi(deleteUnitRoute, async (c) => {
    const { unitId } = c.req.valid("param");
    await runWrite("Deleting a handling unit", (context) =>
      deleteUnit(context, { ...actor(c), unitId }),
    );
    return c.body(null, 204);
  })
  .openapi(packRoute, async (c) => {
    const { unitId } = c.req.valid("param");
    await runWrite("Packing a handling unit", (context) =>
      packUnit(context, { ...actor(c), unitId, ...c.req.valid("json") }),
    );
    return c.json(await getUnit(c.get("workspaceId"), unitId), 200);
  })
  .openapi(unpackRoute, async (c) => {
    const { unitId, contentId } = c.req.valid("param");
    await runWrite("Unpacking a handling unit", (context) =>
      unpackUnit(context, {
        ...actor(c),
        unitId,
        contentId,
        quantity: c.req.valid("json").quantity,
      }),
    );
    return c.json(await getUnit(c.get("workspaceId"), unitId), 200);
  })
  .openapi(statusRoute, async (c) => {
    const { unitId } = c.req.valid("param");
    await runWrite("Closing or reopening a handling unit", (context) =>
      setUnitStatus(context, {
        ...actor(c),
        unitId,
        status: c.req.valid("json").status,
      }),
    );
    return c.json(await getUnit(c.get("workspaceId"), unitId), 200);
  })
  .openapi(nestRoute, async (c) => {
    const { unitId } = c.req.valid("param");
    await runWrite("Nesting a handling unit", (context) =>
      nestUnit(context, {
        ...actor(c),
        unitId,
        parentId: c.req.valid("json").parentId,
      }),
    );
    return c.json(await getUnit(c.get("workspaceId"), unitId), 200);
  })
  .openapi(moveRoute, async (c) => {
    const { unitId } = c.req.valid("param");
    const moved = await moveUnit({
      ...actor(c),
      unitId,
      ...c.req.valid("json"),
    });
    return c.json(moved, 200);
  })
  .openapi(shipmentRoute, async (c) => {
    const { unitId } = c.req.valid("param");
    await runWrite("Putting a handling unit on a shipment", (context) =>
      setUnitShipment(context, {
        ...actor(c),
        unitId,
        documentId: c.req.valid("json").documentId,
      }),
    );
    return c.json(await getUnit(c.get("workspaceId"), unitId), 200);
  });

export default handlingUnitRoutes;

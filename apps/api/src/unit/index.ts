import type { Context, Next } from "hono";
import { HTTPException } from "hono/http-exception";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { validateWorkspaceAccess } from "../utils/validate-workspace-access";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import {
  deletedSchema,
  unitConversionSchema,
  unitListSchema,
  unitSchema,
} from "./response";
import {
  conversionIdParam,
  createConversionBody,
  createUnitBody,
  listUnitsQuery,
  setUnitSystemBody,
  unitIdParam,
  updateConversionBody,
  updateUnitBody,
  workspaceIdParam,
} from "./schema";
import {
  CONVERSION_NOT_FOUND,
  type ConversionRow,
  createConversion,
  createUnit,
  deleteConversion,
  deleteUnit,
  listUnits,
  loadConversion,
  loadUnit,
  setUnitSystem,
  UNIT_NOT_FOUND,
  type UnitRow,
  updateConversion,
  updateUnit,
} from "./service";
import "./subscribers";

// Units of measure (tag "Units"): a platform service, not part of any app.
// Any workspace member reads units and conversions, whether or not an app
// is on; writes need workspace:manage_settings.

export { quantitySchema } from "./schema";
export { assertQuantityFitsUnit } from "./service";

const TAGS = ["Units"];

type Variables = BaseVariables & {
  workspaceId: string;
  unit: UnitRow;
  conversion: ConversionRow;
};

/**
 * Resolves a unit or conversion id in the path to its workspace and checks
 * the caller may use that workspace. Unknown ids and ids of other
 * workspaces both answer 404.
 */
function recordAccess(kind: "unit" | "conversion") {
  return async (c: Context, next: Next) => {
    const userId = c.get("userId");
    if (!userId) throw new HTTPException(401, { message: "Unauthorized" });
    const notFound = kind === "unit" ? UNIT_NOT_FOUND : CONVERSION_NOT_FOUND;
    const row =
      kind === "unit"
        ? await loadUnit(c.req.param("unitId") ?? "")
        : await loadConversion(c.req.param("conversionId") ?? "");
    if (!row) throw new HTTPException(404, { message: notFound });
    try {
      await validateWorkspaceAccess(
        userId,
        row.workspaceId,
        c.get("apiKey")?.id,
      );
    } catch (error) {
      if (error instanceof HTTPException && error.status === 403) {
        throw new HTTPException(404, { message: notFound });
      }
      throw error;
    }
    c.set("workspaceId", row.workspaceId);
    c.set(kind, row);
    return next();
  };
}

const manageSettings = requireWorkspacePermission({
  workspace: ["manage_settings"],
});
const writeErrors = {
  403: errorResponse(
    "No workspace access, or missing workspace:manage_settings",
  ),
};

const listRoute = createRoute({
  method: "get",
  operationId: "listUnits",
  path: "/workspace/{workspaceId}/units",
  tags: TAGS,
  summary: "List units of measure",
  description:
    "The workspace's units and conversions. The first read gives a workspace the standard list (metric on, imperial off, counts and time always on). Any member can read them.",
  middleware: [workspaceAccess.fromParam()] as const,
  request: { params: workspaceIdParam, query: listUnitsQuery },
  responses: {
    200: jsonResponse("Units and conversions", unitListSchema),
    403: errorResponse("No access to the workspace"),
  },
});

const createUnitRoute = createRoute({
  method: "post",
  operationId: "createUnit",
  path: "/workspace/{workspaceId}/units",
  tags: TAGS,
  summary: "Add a unit of measure",
  description:
    "Adds a custom unit. Codes keep their case, but two codes may not differ only by case. Needs workspace:manage_settings.",
  middleware: [workspaceAccess.fromParam(), manageSettings] as const,
  request: {
    params: workspaceIdParam,
    body: {
      required: true,
      content: { "application/json": { schema: createUnitBody } },
    },
  },
  responses: {
    200: jsonResponse("The new unit", unitSchema),
    400: errorResponse("Invalid body"),
    ...writeErrors,
    409: errorResponse("Another unit uses the code (ignoring case)"),
  },
});

const setSystemRoute = createRoute({
  method: "post",
  operationId: "setUnitSystem",
  path: "/workspace/{workspaceId}/units/system",
  tags: TAGS,
  summary: "Use metric or imperial units",
  description:
    "Turns on the standard units of the chosen system and turns off those of the other. Turning a unit off only hides it from pickers. Needs workspace:manage_settings.",
  middleware: [workspaceAccess.fromParam(), manageSettings] as const,
  request: {
    params: workspaceIdParam,
    body: {
      required: true,
      content: { "application/json": { schema: setUnitSystemBody } },
    },
  },
  responses: {
    200: jsonResponse("Units and conversions after the change", unitListSchema),
    400: errorResponse("Invalid body"),
    ...writeErrors,
  },
});

const updateUnitRoute = createRoute({
  method: "patch",
  operationId: "updateUnit",
  path: "/unit/{unitId}",
  tags: TAGS,
  summary: "Change a unit of measure",
  description:
    "Changes the code, name, decimal places, or turns the unit on or off. What a unit measures can't change. Each can't be renamed or turned off. Needs workspace:manage_settings.",
  middleware: [recordAccess("unit"), manageSettings] as const,
  request: {
    params: unitIdParam,
    body: {
      required: true,
      content: { "application/json": { schema: updateUnitBody } },
    },
  },
  responses: {
    200: jsonResponse("The unit after the change", unitSchema),
    400: errorResponse("Invalid body"),
    403: errorResponse("Missing workspace:manage_settings"),
    404: errorResponse(
      "Unknown unit, or one in a workspace the caller can't reach",
    ),
    409: errorResponse("The code is taken, or the unit is Each"),
  },
});

const deleteUnitRoute = createRoute({
  method: "delete",
  operationId: "deleteUnit",
  path: "/unit/{unitId}",
  tags: TAGS,
  summary: "Delete a unit of measure",
  description:
    "Deletes a unit no record uses, with its conversions. A unit in use is refused with 409; turn it off instead. Each can never be deleted. Needs workspace:manage_settings.",
  middleware: [recordAccess("unit"), manageSettings] as const,
  request: { params: unitIdParam },
  responses: {
    200: jsonResponse("The unit was deleted", deletedSchema),
    403: errorResponse("Missing workspace:manage_settings"),
    404: errorResponse(
      "Unknown unit, or one in a workspace the caller can't reach",
    ),
    409: errorResponse("Records use the unit, or the unit is Each"),
  },
});

const createConversionRoute = createRoute({
  method: "post",
  operationId: "createUnitConversion",
  path: "/workspace/{workspaceId}/unit-conversions",
  tags: TAGS,
  summary: "Add a unit conversion",
  description:
    "Says how many target units one source unit equals. Both units must measure the same thing. A conversion works both ways and chains with others, and each pair has one conversion. Needs workspace:manage_settings.",
  middleware: [workspaceAccess.fromParam(), manageSettings] as const,
  request: {
    params: workspaceIdParam,
    body: {
      required: true,
      content: { "application/json": { schema: createConversionBody } },
    },
  },
  responses: {
    200: jsonResponse("The new conversion", unitConversionSchema),
    400: errorResponse(
      "Invalid factor, the same unit twice, or units that measure different things",
    ),
    ...writeErrors,
    404: errorResponse("A unit is unknown or in another workspace"),
    409: errorResponse("The pair already has a conversion"),
  },
});

const updateConversionRoute = createRoute({
  method: "patch",
  operationId: "updateUnitConversion",
  path: "/unit-conversion/{conversionId}",
  tags: TAGS,
  summary: "Change a unit conversion",
  description: "Changes the factor. Needs workspace:manage_settings.",
  middleware: [recordAccess("conversion"), manageSettings] as const,
  request: {
    params: conversionIdParam,
    body: {
      required: true,
      content: { "application/json": { schema: updateConversionBody } },
    },
  },
  responses: {
    200: jsonResponse("The conversion after the change", unitConversionSchema),
    400: errorResponse("Invalid factor"),
    403: errorResponse("Missing workspace:manage_settings"),
    404: errorResponse(
      "Unknown conversion, or one in a workspace the caller can't reach",
    ),
  },
});

const deleteConversionRoute = createRoute({
  method: "delete",
  operationId: "deleteUnitConversion",
  path: "/unit-conversion/{conversionId}",
  tags: TAGS,
  summary: "Delete a unit conversion",
  description: "Removes the conversion. Needs workspace:manage_settings.",
  middleware: [recordAccess("conversion"), manageSettings] as const,
  request: { params: conversionIdParam },
  responses: {
    200: jsonResponse("The conversion was deleted", deletedSchema),
    403: errorResponse("Missing workspace:manage_settings"),
    404: errorResponse(
      "Unknown conversion, or one in a workspace the caller can't reach",
    ),
  },
});

const units = apiRouter<Variables>()
  .openapi(listRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const { includeInactive } = c.req.valid("query");
    return c.json(
      await listUnits(workspaceId, {
        includeInactive: includeInactive !== "false",
      }),
      200,
    );
  })
  .openapi(createUnitRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const unit = await createUnit({
      workspaceId,
      userId: c.get("userId"),
      ...c.req.valid("json"),
    });
    return c.json(unit, 200);
  })
  .openapi(setSystemRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const { system } = c.req.valid("json");
    return c.json(
      await setUnitSystem(workspaceId, c.get("userId"), system),
      200,
    );
  })
  .openapi(updateUnitRoute, async (c) => {
    const unit = await updateUnit(
      c.get("unit"),
      c.get("userId"),
      c.req.valid("json"),
    );
    return c.json(unit, 200);
  })
  .openapi(deleteUnitRoute, async (c) => {
    return c.json(await deleteUnit(c.get("unit"), c.get("userId")), 200);
  })
  .openapi(createConversionRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const conversion = await createConversion({
      workspaceId,
      userId: c.get("userId"),
      ...c.req.valid("json"),
    });
    return c.json(conversion, 200);
  })
  .openapi(updateConversionRoute, async (c) => {
    const { factor } = c.req.valid("json");
    return c.json(
      await updateConversion(c.get("conversion"), c.get("userId"), factor),
      200,
    );
  })
  .openapi(deleteConversionRoute, async (c) => {
    return c.json(
      await deleteConversion(c.get("conversion"), c.get("userId")),
      200,
    );
  });

export default units;

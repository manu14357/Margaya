import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
  z,
} from "../openapi";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import {
  createGaugeType,
  gaugeTypeAccess,
  listGaugeTypes,
  updateGaugeType,
} from "./gauge-types";
import { requireQualityApp } from "./platform";
import { gaugeTypeListSchema, gaugeTypeSchema } from "./response";
import {
  createGaugeTypeBody,
  gaugeTypeIdParam,
  updateGaugeTypeBody,
  workspaceIdParam,
} from "./schema";

// The workspace's gauge types. Mounted on the Quality router.

const TAGS = ["Quality"];
const APP_OFF = "the Quality app is off (code APP_DISABLED)";
const SETTINGS = { workspace: ["manage_settings"] };

type Variables = BaseVariables & { workspaceId: string };

const jsonBody = <T>(schema: T) => ({
  required: true,
  content: { "application/json": { schema } },
});

const listRoute = createRoute({
  method: "get",
  operationId: "listGaugeTypes",
  path: "/workspace/{workspaceId}/gauge-types",
  tags: TAGS,
  summary: "List gauge types",
  description:
    "The workspace's gauge types by name, with how many gauges have each. Archived ones only with includeArchived=true. Needs gauge:read.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ gauge: ["read"] }),
    requireQualityApp(),
  ] as const,
  request: {
    params: workspaceIdParam,
    query: z.object({ includeArchived: z.enum(["true", "false"]).optional() }),
  },
  responses: {
    200: jsonResponse("The types", gaugeTypeListSchema),
    403: errorResponse(`Missing gauge:read, or ${APP_OFF}`),
  },
});

const createTypeRoute = createRoute({
  method: "post",
  operationId: "createGaugeType",
  path: "/workspace/{workspaceId}/gauge-types",
  tags: TAGS,
  summary: "Create a gauge type",
  description:
    "Names are unique in the workspace, ignoring case. Needs workspace:manage_settings.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission(SETTINGS),
    requireQualityApp(),
  ] as const,
  request: { params: workspaceIdParam, body: jsonBody(createGaugeTypeBody) },
  responses: {
    200: jsonResponse("The type", gaugeTypeSchema),
    403: errorResponse(`Missing workspace:manage_settings, or ${APP_OFF}`),
    409: errorResponse("The name is taken"),
  },
});

const updateTypeRoute = createRoute({
  method: "patch",
  operationId: "updateGaugeType",
  path: "/gauge-type/{typeId}",
  tags: TAGS,
  summary: "Rename, archive or restore a gauge type",
  description:
    "Types are never deleted: archived ones stay on their gauges. Needs workspace:manage_settings.",
  middleware: [
    gaugeTypeAccess(),
    requireWorkspacePermission(SETTINGS),
    requireQualityApp(),
  ] as const,
  request: { params: gaugeTypeIdParam, body: jsonBody(updateGaugeTypeBody) },
  responses: {
    200: jsonResponse("The type", gaugeTypeSchema),
    403: errorResponse(`Missing workspace:manage_settings, or ${APP_OFF}`),
    404: errorResponse("Type not found"),
    409: errorResponse("The name is taken"),
  },
});

const gaugeTypeRoutes = apiRouter<Variables>()
  .openapi(listRoute, async (c) =>
    c.json(
      await listGaugeTypes(
        c.req.valid("param").workspaceId,
        c.req.valid("query").includeArchived === "true",
      ),
      200,
    ),
  )
  .openapi(createTypeRoute, async (c) =>
    c.json(
      await createGaugeType(
        c.req.valid("param").workspaceId,
        c.get("userId"),
        c.req.valid("json").name,
      ),
      200,
    ),
  )
  .openapi(updateTypeRoute, async (c) =>
    c.json(
      await updateGaugeType(
        c.req.valid("param").typeId,
        c.get("userId"),
        c.req.valid("json"),
      ),
      200,
    ),
  );

export default gaugeTypeRoutes;

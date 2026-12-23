import { registerItemAccess } from "../asset-register/access";
import type { ItemRow } from "../asset-register/service";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import {
  createGaugeStudy,
  deleteGaugeStudy,
  getGaugeStudy,
  listGaugeStudies,
  updateGaugeStudy,
} from "./gauge-studies";
import { requireQualityApp } from "./platform";
import {
  deletedSchema,
  gaugeStudyListSchema,
  gaugeStudySchema,
} from "./response";
import {
  createGaugeStudyBody,
  gaugeParam,
  gaugeStudyParam,
  updateGaugeStudyBody,
} from "./schema";

// Gauge R&R studies on a gauge. Mounted on the Quality router.

const TAGS = ["Quality"];
const APP_OFF = "the Quality app is off (code APP_DISABLED)";

type Variables = BaseVariables & {
  workspaceId: string;
  registerItem: ItemRow;
};

const onGauge = (
  permissions: Parameters<typeof requireWorkspacePermission>[0],
) =>
  [
    registerItemAccess("registerItemId"),
    requireWorkspacePermission(permissions),
    requireQualityApp(),
  ] as const;

const jsonBody = <T>(schema: T) => ({
  required: true,
  content: { "application/json": { schema } },
});

const listRoute = createRoute({
  method: "get",
  operationId: "listGaugeStudies",
  path: "/gauge/{registerItemId}/studies",
  tags: TAGS,
  summary: "List a gauge's R&R studies",
  description:
    "Newest first, at most 100, each with how many readings are in and, once complete, its %GRR, number of distinct categories and verdict. Needs gauge:read.",
  middleware: [...onGauge({ gauge: ["read"] })] as const,
  request: { params: gaugeParam },
  responses: {
    200: jsonResponse("The studies", gaugeStudyListSchema),
    403: errorResponse(`Missing gauge:read, or ${APP_OFF}`),
    404: errorResponse("Not a gauge"),
  },
});

const getRoute = createRoute({
  method: "get",
  operationId: "getGaugeStudy",
  path: "/gauge/{registerItemId}/studies/{studyId}",
  tags: TAGS,
  summary: "Get a gauge R&R study",
  description:
    "The study with its readings and, once every reading is in, its results. Needs gauge:read.",
  middleware: [...onGauge({ gauge: ["read"] })] as const,
  request: { params: gaugeStudyParam },
  responses: {
    200: jsonResponse("The study", gaugeStudySchema),
    403: errorResponse(`Missing gauge:read, or ${APP_OFF}`),
    404: errorResponse("Not a gauge, or the study is not on it"),
  },
});

const createRouteDef = createRoute({
  method: "post",
  operationId: "createGaugeStudy",
  path: "/gauge/{registerItemId}/studies",
  tags: TAGS,
  summary: "Start a gauge R&R study",
  description:
    "A crossed study: every operator measures every part trialCount times. Readings may come now or later; results are worked out when every reading is in, by average and range (2-3 operators, 2-3 trials, 2-10 parts) or ANOVA (any size). Needs gauge:update.",
  middleware: [...onGauge({ gauge: ["update"] })] as const,
  request: { params: gaugeParam, body: jsonBody(createGaugeStudyBody) },
  responses: {
    201: jsonResponse("The study", gaugeStudySchema),
    400: errorResponse(
      "Readings that don't match the size, or a size the average and range method can't take",
    ),
    403: errorResponse(`Missing gauge:update, or ${APP_OFF}`),
    404: errorResponse("Not a gauge"),
  },
});

const updateRoute = createRoute({
  method: "patch",
  operationId: "updateGaugeStudy",
  path: "/gauge/{registerItemId}/studies/{studyId}",
  tags: TAGS,
  summary: "Change a gauge R&R study",
  description:
    "Changes any field. A new number of operators, parts or trials without readings keeps the readings that still fit. The results are worked out again. Needs gauge:update.",
  middleware: [...onGauge({ gauge: ["update"] })] as const,
  request: { params: gaugeStudyParam, body: jsonBody(updateGaugeStudyBody) },
  responses: {
    200: jsonResponse("The study", gaugeStudySchema),
    400: errorResponse(
      "Readings that don't match the size, or a size the average and range method can't take",
    ),
    403: errorResponse(`Missing gauge:update, or ${APP_OFF}`),
    404: errorResponse("Not a gauge, or the study is not on it"),
  },
});

const deleteRoute = createRoute({
  method: "delete",
  operationId: "deleteGaugeStudy",
  path: "/gauge/{registerItemId}/studies/{studyId}",
  tags: TAGS,
  summary: "Delete a gauge R&R study",
  description: "Needs gauge:update.",
  middleware: [...onGauge({ gauge: ["update"] })] as const,
  request: { params: gaugeStudyParam },
  responses: {
    200: jsonResponse("Deleted", deletedSchema),
    403: errorResponse(`Missing gauge:update, or ${APP_OFF}`),
    404: errorResponse("Not a gauge, or the study is not on it"),
  },
});

const gaugeStudyRoutes = apiRouter<Variables>()
  .openapi(listRoute, async (c) =>
    c.json(await listGaugeStudies(c.get("registerItem")), 200),
  )
  .openapi(getRoute, async (c) =>
    c.json(
      await getGaugeStudy(c.get("registerItem"), c.req.valid("param").studyId),
      200,
    ),
  )
  .openapi(createRouteDef, async (c) =>
    c.json(
      await createGaugeStudy(
        c.get("registerItem"),
        c.get("userId"),
        c.req.valid("json"),
      ),
      201,
    ),
  )
  .openapi(updateRoute, async (c) =>
    c.json(
      await updateGaugeStudy(
        c.get("registerItem"),
        c.req.valid("param").studyId,
        c.get("userId"),
        c.req.valid("json"),
      ),
      200,
    ),
  )
  .openapi(deleteRoute, async (c) =>
    c.json(
      await deleteGaugeStudy(
        c.get("registerItem"),
        c.req.valid("param").studyId,
        c.get("userId"),
      ),
      200,
    ),
  );

export default gaugeStudyRoutes;

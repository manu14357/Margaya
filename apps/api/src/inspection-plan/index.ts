import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { requireQualityApp } from "../quality/platform";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { planAccess } from "./access";
import { itemControlPlan } from "./control-plan";
import {
  controlPlanSchema,
  deletedSchema,
  planListSchema,
  planSchema,
  samplingPreviewSchema,
} from "./response";
import { aqlPlan } from "./sampling";
import {
  createPlanBody,
  itemIdParam,
  listPlansQuery,
  planIdParam,
  samplingPreviewQuery,
  updatePlanBody,
  workspaceIdParam,
} from "./schema";
import {
  activatePlan,
  archivePlan,
  createPlan,
  deletePlan,
  listPlans,
  type PlanRow,
  planDetail,
  revisePlan,
  updatePlan,
} from "./service";
import "./records";

// Quality II: inspection plans, sampling and control plans.
// Mounted on the Quality router (quality/index.ts), so every path here sits
// under /api/quality. Reading needs inspection_plan:read, changing it
// inspection_plan:update; every route runs the Quality app gate after.

const TAGS = ["Quality"];
const APP_OFF = "the Quality app is off (code APP_DISABLED)";

type Variables = BaseVariables & {
  workspaceId: string;
  inspectionPlan: PlanRow;
};

function jsonBody<T>(schema: T) {
  return { required: true, content: { "application/json": { schema } } };
}

type Needs = Parameters<typeof requireWorkspacePermission>[0];
const inWorkspace = (needs: Needs) =>
  [
    workspaceAccess.fromParam(),
    requireWorkspacePermission(needs),
    requireQualityApp(),
  ] as const;
const onPlan = (needs: Needs) =>
  [
    planAccess(),
    requireWorkspacePermission(needs),
    requireQualityApp(),
  ] as const;

const READ = { inspection_plan: ["read"] };
const UPDATE = { inspection_plan: ["update"] };

const listRoute = createRoute({
  method: "get",
  operationId: "listInspectionPlans",
  path: "/workspace/{workspaceId}/inspection-plans",
  tags: TAGS,
  summary: "List inspection plans",
  description:
    "Each plan's draft and active revision by default. Filters: status, usage, item, supplier and text (number or name). Needs inspection_plan:read.",
  middleware: [...inWorkspace(READ)] as const,
  request: { params: workspaceIdParam, query: listPlansQuery },
  responses: {
    200: jsonResponse("The plans", planListSchema),
    403: errorResponse(`Missing inspection_plan:read, or ${APP_OFF}`),
  },
});

const createRouteDef = createRoute({
  method: "post",
  operationId: "createInspectionPlan",
  path: "/workspace/{workspaceId}/inspection-plans",
  tags: TAGS,
  summary: "Create an inspection plan",
  description:
    "Makes revision 1 as a draft. A receipt plan names an item, a supplier or both; an operation plan an item and one of its make method's operations; a final plan an item. Needs inspection_plan:update.",
  middleware: [...inWorkspace(UPDATE)] as const,
  request: { params: workspaceIdParam, body: jsonBody(createPlanBody) },
  responses: {
    200: jsonResponse("The plan", planSchema),
    400: errorResponse("A field is missing or does not fit"),
    403: errorResponse(`Missing inspection_plan:update, or ${APP_OFF}`),
    404: errorResponse("Item, operation or supplier not found"),
  },
});

const getRoute = createRoute({
  method: "get",
  operationId: "getInspectionPlan",
  path: "/inspection-plan/{planId}",
  tags: TAGS,
  summary: "Get an inspection plan",
  description:
    "The revision with its characteristics and the list of its family's revisions. Needs inspection_plan:read.",
  middleware: [...onPlan(READ)] as const,
  request: { params: planIdParam },
  responses: {
    200: jsonResponse("The plan", planSchema),
    403: errorResponse(`Missing inspection_plan:read, or ${APP_OFF}`),
    404: errorResponse("Inspection plan not found"),
  },
});

const updateRouteDef = createRoute({
  method: "patch",
  operationId: "updateInspectionPlan",
  path: "/inspection-plan/{planId}",
  tags: TAGS,
  summary: "Edit a draft inspection plan",
  description:
    "Saves the fields given; `characteristics` replaces the whole list. Only a draft is edited, and a later revision keeps what it is attached to. Needs inspection_plan:update.",
  middleware: [...onPlan(UPDATE)] as const,
  request: { params: planIdParam, body: jsonBody(updatePlanBody) },
  responses: {
    200: jsonResponse("The plan", planSchema),
    400: errorResponse("A field is missing or does not fit"),
    403: errorResponse(`Missing inspection_plan:update, or ${APP_OFF}`),
    404: errorResponse("Inspection plan not found"),
    409: errorResponse("Not a draft"),
  },
});

const deleteRouteDef = createRoute({
  method: "delete",
  operationId: "deleteInspectionPlan",
  path: "/inspection-plan/{planId}",
  tags: TAGS,
  summary: "Delete a draft inspection plan",
  description: "Only a draft is deleted. Needs inspection_plan:update.",
  middleware: [...onPlan(UPDATE)] as const,
  request: { params: planIdParam },
  responses: {
    200: jsonResponse("Deleted", deletedSchema),
    403: errorResponse(`Missing inspection_plan:update, or ${APP_OFF}`),
    404: errorResponse("Inspection plan not found"),
    409: errorResponse("Not a draft"),
  },
});

const activateRoute = createRoute({
  method: "post",
  operationId: "activateInspectionPlan",
  path: "/inspection-plan/{planId}/activate",
  tags: TAGS,
  summary: "Activate an inspection plan",
  description:
    "Makes the draft the active revision; the one active before is archived. New lots use it from now on. Refused without characteristics, or while another plan is active for the same target. Needs inspection_plan:update.",
  middleware: [...onPlan(UPDATE)] as const,
  request: { params: planIdParam },
  responses: {
    200: jsonResponse("The plan", planSchema),
    403: errorResponse(`Missing inspection_plan:update, or ${APP_OFF}`),
    404: errorResponse("Inspection plan not found"),
    409: errorResponse("Not a draft, no characteristics, or a clash"),
  },
});

const reviseRoute = createRoute({
  method: "post",
  operationId: "reviseInspectionPlan",
  path: "/inspection-plan/{planId}/revise",
  tags: TAGS,
  summary: "Make a new revision",
  description:
    "Copies the family's newest revision into a draft with the next number. Refused while a draft exists. Needs inspection_plan:update.",
  middleware: [...onPlan(UPDATE)] as const,
  request: { params: planIdParam },
  responses: {
    200: jsonResponse("The new draft", planSchema),
    403: errorResponse(`Missing inspection_plan:update, or ${APP_OFF}`),
    404: errorResponse("Inspection plan not found"),
    409: errorResponse("A draft exists already"),
  },
});

const archiveRoute = createRoute({
  method: "post",
  operationId: "archiveInspectionPlan",
  path: "/inspection-plan/{planId}/archive",
  tags: TAGS,
  summary: "Archive an inspection plan",
  description:
    "Stops the active revision: no new lots open with it. Lots it opened keep it. Needs inspection_plan:update.",
  middleware: [...onPlan(UPDATE)] as const,
  request: { params: planIdParam },
  responses: {
    200: jsonResponse("The plan", planSchema),
    403: errorResponse(`Missing inspection_plan:update, or ${APP_OFF}`),
    404: errorResponse("Inspection plan not found"),
    409: errorResponse("Not active"),
  },
});

const controlPlanRoute = createRoute({
  method: "get",
  operationId: "getItemControlPlan",
  path: "/workspace/{workspaceId}/control-plans/{itemId}",
  tags: TAGS,
  summary: "Get an item's control plan",
  description:
    "Read from the item's active inspection plans: goods-in, each operation and the finished item, with spec, method, gauge, sampling and reaction plan. Needs inspection_plan:read.",
  middleware: [...inWorkspace(READ)] as const,
  request: { params: itemIdParam },
  responses: {
    200: jsonResponse("The control plan", controlPlanSchema),
    403: errorResponse(`Missing inspection_plan:read, or ${APP_OFF}`),
    404: errorResponse("Item not found"),
  },
});

const samplingRoute = createRoute({
  method: "get",
  operationId: "previewInspectionSampling",
  path: "/workspace/{workspaceId}/inspection-sampling",
  tags: TAGS,
  summary: "Preview AQL sampling",
  description:
    "The code letter, sample size and accept and reject numbers for a lot size, inspection level and AQL, at normal, tightened and reduced inspection. Needs inspection_plan:read.",
  middleware: [...inWorkspace(READ)] as const,
  request: { params: workspaceIdParam, query: samplingPreviewQuery },
  responses: {
    200: jsonResponse("The plans", samplingPreviewSchema),
    403: errorResponse(`Missing inspection_plan:read, or ${APP_OFF}`),
  },
});

const inspectionPlans = apiRouter<Variables>()
  .openapi(listRoute, async (c) =>
    c.json(
      await listPlans(c.req.valid("param").workspaceId, c.req.valid("query")),
      200,
    ),
  )
  .openapi(createRouteDef, async (c) => {
    const plan = await createPlan(
      c.req.valid("param").workspaceId,
      c.get("userId"),
      c.req.valid("json"),
    );
    return c.json(await planDetail(plan), 200);
  })
  .openapi(controlPlanRoute, async (c) => {
    const { workspaceId, itemId } = c.req.valid("param");
    return c.json(await itemControlPlan(workspaceId, itemId), 200);
  })
  .openapi(samplingRoute, async (c) => {
    const { lotSize, level, aql } = c.req.valid("query");
    return c.json(
      (["normal", "tightened", "reduced"] as const).map((severity) => ({
        severity,
        ...aqlPlan({ lotSize, level, aql, severity }),
      })),
      200,
    );
  })
  .openapi(getRoute, async (c) =>
    c.json(await planDetail(c.get("inspectionPlan")), 200),
  )
  .openapi(updateRouteDef, async (c) => {
    const plan = await updatePlan(
      c.get("inspectionPlan"),
      c.get("userId"),
      c.req.valid("json"),
    );
    return c.json(await planDetail(plan), 200);
  })
  .openapi(deleteRouteDef, async (c) =>
    c.json(await deletePlan(c.get("inspectionPlan"), c.get("userId")), 200),
  )
  .openapi(activateRoute, async (c) => {
    const plan = await activatePlan(c.get("inspectionPlan"), c.get("userId"));
    return c.json(await planDetail(plan), 200);
  })
  .openapi(reviseRoute, async (c) => {
    const plan = await revisePlan(c.get("inspectionPlan"), c.get("userId"));
    return c.json(await planDetail(plan), 200);
  })
  .openapi(archiveRoute, async (c) => {
    const plan = await archivePlan(c.get("inspectionPlan"), c.get("userId"));
    return c.json(await planDetail(plan), 200);
  });

export default inspectionPlans;

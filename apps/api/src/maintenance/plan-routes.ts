import type { Context } from "hono";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { requestHiddenProjectIds } from "../project/visibility";
import { assertProjectPermission } from "../utils/project-permission-probe";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { recordAccess } from "./access";
import {
  createPlan,
  deletePlan,
  generatePlan,
  getPlan,
  listPlans,
  loadPlan,
  PLAN_NOT_FOUND,
  type PlanRow,
  updatePlan,
} from "./plans";
import { requireWorkspaceApp } from "./platform";
import {
  deletedSchema,
  generateResultSchema,
  planListSchema,
  planSchema,
} from "./response";
import {
  createPlanBody,
  idParam,
  listPlansQuery,
  updatePlanBody,
  workspaceIdParam,
} from "./schema";
import { MAINTENANCE_APP_KEY } from "./types";

// Preventive maintenance plans (tag "Maintenance: plans"). A plan creates one
// order per due occurrence, never two for the same day, when it is saved,
// on "generate now" and from the scheduler.

const TAGS = ["Maintenance: plans"];
const app = requireWorkspaceApp(MAINTENANCE_APP_KEY);
const APP_OFF = "The Maintenance app is off in this workspace";

type Variables = BaseVariables & {
  workspaceId: string;
  projectId?: string;
  plan: PlanRow;
};

const planAccess = recordAccess("plan", loadPlan, PLAN_NOT_FOUND);

/**
 * A plan's orders are tasks in its project: the caller must see that project
 * and may create tasks there (a restricted project's role ceiling applies).
 * Hidden answers 404, no task:create 403.
 */
async function assertTaskCreate(
  c: Context,
  projectId: string | null | undefined,
) {
  if (!projectId) return;
  await assertProjectPermission(
    c,
    projectId,
    { task: ["create"] },
    {
      notFound: "Project not found",
      forbidden: "Missing task:create permission in the plan's project",
    },
  );
}

const listPlansRoute = createRoute({
  method: "get",
  operationId: "listMaintenancePlans",
  path: "/workspace/{workspaceId}/plans",
  tags: TAGS,
  summary: "List preventive maintenance plans",
  description:
    "Plans in projects the caller can't see are left out. Needs maintenance:read.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ maintenance: ["read"] }),
    app,
  ] as const,
  request: { params: workspaceIdParam, query: listPlansQuery },
  responses: {
    200: jsonResponse("The plans", planListSchema),
    403: errorResponse(`Missing maintenance:read, or ${APP_OFF}`),
  },
});

const createPlanRoute = createRoute({
  method: "post",
  operationId: "createMaintenancePlan",
  path: "/workspace/{workspaceId}/plans",
  tags: TAGS,
  summary: "Create a preventive maintenance plan",
  description:
    "The first occurrence is the start date, or one interval from today. Orders due within the lead days are created at once. Needs maintenance:update, and task:create in the plan's project.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ maintenance: ["update"] }),
    app,
  ] as const,
  request: {
    params: workspaceIdParam,
    body: {
      required: true,
      content: { "application/json": { schema: createPlanBody } },
    },
  },
  responses: {
    200: jsonResponse("The new plan", planSchema),
    400: errorResponse("An invalid field, reference or start date"),
    403: errorResponse(
      `Missing maintenance:update or task:create in the project, or ${APP_OFF}`,
    ),
    404: errorResponse("Project not found"),
  },
});

const getPlanRoute = createRoute({
  method: "get",
  operationId: "getMaintenancePlan",
  path: "/plans/{id}",
  tags: TAGS,
  summary: "Get a preventive maintenance plan",
  description: "Needs maintenance:read.",
  middleware: [
    planAccess,
    requireWorkspacePermission({ maintenance: ["read"] }),
    app,
  ] as const,
  request: { params: idParam },
  responses: {
    200: jsonResponse("The plan", planSchema),
    403: errorResponse(`Missing maintenance:read, or ${APP_OFF}`),
    404: errorResponse(PLAN_NOT_FOUND),
  },
});

const updatePlanRoute = createRoute({
  method: "patch",
  operationId: "updateMaintenancePlan",
  path: "/plans/{id}",
  tags: TAGS,
  summary: "Update a preventive maintenance plan",
  description:
    "A new schedule, or switching the plan back on, moves the next occurrence to the first one from today; occurrences missed while it was off are not created. Moving it to another project needs task:create there. Needs maintenance:update.",
  middleware: [
    planAccess,
    requireWorkspacePermission({ maintenance: ["update"] }),
    app,
  ] as const,
  request: {
    params: idParam,
    body: {
      required: true,
      content: { "application/json": { schema: updatePlanBody } },
    },
  },
  responses: {
    200: jsonResponse("The plan", planSchema),
    400: errorResponse("An invalid field, reference or start date"),
    403: errorResponse(`Missing maintenance:update, or ${APP_OFF}`),
    404: errorResponse(PLAN_NOT_FOUND),
  },
});

const deletePlanRoute = createRoute({
  method: "delete",
  operationId: "deleteMaintenancePlan",
  path: "/plans/{id}",
  tags: TAGS,
  summary: "Delete a preventive maintenance plan",
  description:
    "Orders it already created stay, without their plan link. Needs maintenance:delete.",
  middleware: [
    planAccess,
    requireWorkspacePermission({ maintenance: ["delete"] }),
    app,
  ] as const,
  request: { params: idParam },
  responses: {
    200: jsonResponse("The deleted plan's id", deletedSchema),
    403: errorResponse(`Missing maintenance:delete, or ${APP_OFF}`),
    404: errorResponse(PLAN_NOT_FOUND),
  },
});

const generatePlanRoute = createRoute({
  method: "post",
  operationId: "generateMaintenancePlan",
  path: "/plans/{id}/generate-now",
  tags: TAGS,
  summary: "Create a plan's due orders now",
  description:
    "Creates the orders that are due (within the lead days) and not created yet; running it twice creates nothing more. Needs maintenance:update, and task:create in the plan's project.",
  middleware: [
    planAccess,
    requireWorkspacePermission({ maintenance: ["update"] }),
    app,
  ] as const,
  request: { params: idParam },
  responses: {
    200: jsonResponse("How many orders were created", generateResultSchema),
    403: errorResponse(
      `Missing maintenance:update or task:create in the plan's project, or ${APP_OFF}`,
    ),
    404: errorResponse(PLAN_NOT_FOUND),
  },
});

const planRoutes = apiRouter<Variables>()
  .openapi(listPlansRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    return c.json(
      await listPlans(
        workspaceId,
        c.req.valid("query"),
        await requestHiddenProjectIds(c),
      ),
      200,
    );
  })
  .openapi(createPlanRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const body = c.req.valid("json");
    await assertTaskCreate(c, body.projectId);
    return c.json(
      await createPlan(
        workspaceId,
        c.get("userId"),
        body,
        await requestHiddenProjectIds(c),
      ),
      200,
    );
  })
  .openapi(getPlanRoute, async (c) =>
    c.json(await getPlan(c.get("plan"), await requestHiddenProjectIds(c)), 200),
  )
  .openapi(updatePlanRoute, async (c) => {
    const body = c.req.valid("json");
    if (body.projectId && body.projectId !== c.get("plan").projectId) {
      await assertTaskCreate(c, body.projectId);
    }
    return c.json(
      await updatePlan(
        c.get("plan"),
        c.get("userId"),
        body,
        await requestHiddenProjectIds(c),
      ),
      200,
    );
  })
  .openapi(deletePlanRoute, async (c) =>
    c.json(await deletePlan(c.get("plan"), c.get("userId")), 200),
  )
  .openapi(generatePlanRoute, async (c) => {
    const plan = c.get("plan");
    await assertTaskCreate(c, plan.projectId);
    return c.json(
      await generatePlan(plan.id, { actorId: c.get("userId") }),
      200,
    );
  });

export default planRoutes;

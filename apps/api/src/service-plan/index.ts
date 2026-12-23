import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { requestHiddenProjectIds } from "../project/visibility";
import { requireServiceApp } from "../service/platform";
import { newJobProject } from "../service-job/service";
import { assertProjectPermission } from "../utils/project-permission-probe";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import {
  checkUnitPlans,
  createPlan,
  deletePlan,
  listPlans,
  readMeter,
  updatePlan,
} from "./plans";
import {
  meterReadingSchema,
  planListSchema,
  planRunSchema,
  planSchema,
} from "./response";
import {
  createPlanBody,
  listPlansQuery,
  meterReadingBody,
  planParam,
  runPlanBody,
  unitParam,
  updatePlanBody,
  workspaceParam,
} from "./schema";
import { loadPlan, PLAN_NOT_FOUND, runPlan } from "./service";

// Planned service on customer units. Mounted at /service through the
// Service router. Paths: /{workspaceId}/plans…, /{workspaceId}/units/{id}/
// hours. Reading needs service_unit:read, writing service_unit:update, and
// making a job also service_job:create in the plan's project.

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
const UPDATE = access({ service_unit: ["read", "update"] });
const RUN = access({ service_unit: ["read"], service_job: ["create"] });

const body = <Schema>(schema: Schema) => ({
  required: true,
  content: { "application/json": { schema } },
});
const denied = (permission: string) =>
  errorResponse(`No workspace access, missing ${permission}, or ${APP_OFF}`);
const gone = errorResponse(PLAN_NOT_FOUND);
const one = jsonResponse("The plan", planSchema);

const listRoute = createRoute({
  method: "get",
  operationId: "listServicePlans",
  path: "/{workspaceId}/plans",
  tags: TAGS,
  summary: "List service plans",
  description:
    "Planned service on customer units, the next due first, with the hours left by the last reading. Needs service_unit:read.",
  middleware: [...READ] as const,
  request: { params: workspaceParam, query: listPlansQuery },
  responses: {
    200: jsonResponse("A page of plans", planListSchema),
    403: denied("service_unit:read"),
  },
});

const createPlanRoute = createRoute({
  method: "post",
  operationId: "createServicePlan",
  path: "/{workspaceId}/plans",
  tags: TAGS,
  summary: "Create a service plan",
  description:
    "Every N months, every N running hours, or both (whichever comes first). A job is made the lead days before it is due. Needs service_unit:update.",
  middleware: [...UPDATE] as const,
  request: { params: workspaceParam, body: body(createPlanBody) },
  responses: {
    201: one,
    400: errorResponse("An invalid field"),
    403: denied("service_unit:update"),
    404: errorResponse("Unknown unit or project"),
  },
});

const updatePlanRoute = createRoute({
  method: "patch",
  operationId: "updateServicePlan",
  path: "/{workspaceId}/plans/{planId}",
  tags: TAGS,
  summary: "Change a service plan",
  description: "Only the fields sent change. Needs service_unit:update.",
  middleware: [...UPDATE] as const,
  request: { params: planParam, body: body(updatePlanBody) },
  responses: {
    200: one,
    400: errorResponse("An invalid field"),
    403: denied("service_unit:update"),
    404: gone,
  },
});

const deletePlanRoute = createRoute({
  method: "delete",
  operationId: "deleteServicePlan",
  path: "/{workspaceId}/plans/{planId}",
  tags: TAGS,
  summary: "Delete a service plan",
  description: "Jobs it made stay. Needs service_unit:update.",
  middleware: [...UPDATE] as const,
  request: { params: planParam },
  responses: {
    204: { description: "Deleted" },
    403: denied("service_unit:update"),
    404: gone,
  },
});

const runRoute = createRoute({
  method: "post",
  operationId: "runServicePlan",
  path: "/{workspaceId}/plans/{planId}/run",
  tags: TAGS,
  summary: "Make a service plan's job now",
  description:
    "Whether due or not; the next due day moves on from today. Refused while the plan's last job is open. Needs service_unit:read and service_job:create in the plan's project.",
  middleware: [...RUN] as const,
  request: { params: planParam, body: body(runPlanBody) },
  responses: {
    200: jsonResponse("The job made", planRunSchema),
    403: denied("service_job:create"),
    404: gone,
    409: errorResponse("The plan's last job is still open"),
    422: errorResponse("The unit is retired, or no project is set for jobs"),
  },
});

const meterRoute = createRoute({
  method: "post",
  operationId: "readServiceUnitMeter",
  path: "/{workspaceId}/units/{unitId}/hours",
  tags: TAGS,
  summary: "Record a unit's running hours",
  description:
    "The hours on the unit's meter now; never lower than the last reading. Plans by hours that are due make their jobs, where you may make one; the others follow on the next hourly check. Needs service_unit:update.",
  middleware: [...UPDATE] as const,
  request: { params: unitParam, body: body(meterReadingBody) },
  responses: {
    200: jsonResponse("The reading", meterReadingSchema),
    400: errorResponse("An invalid field"),
    403: denied("service_unit:update"),
    404: errorResponse("Unit not found"),
    422: errorResponse("Lower than the last reading"),
  },
});

async function readerOf(c: Context) {
  return {
    workspaceId: c.get("workspaceId") as string,
    hiddenProjectIds: await requestHiddenProjectIds(c),
  };
}

async function planOut(c: Context, planId: string) {
  const reader = await readerOf(c);
  const plan = await loadPlan(db, reader.workspaceId, planId);
  const { plans } = await listPlans(reader, {
    unitId: plan.unitId,
    limit: 200,
    offset: 0,
  });
  const found = plans.find((row) => row.id === planId);
  if (!found) throw new Error("The plan is missing from its unit");
  return found;
}

/** Making a job needs the right to make one in the project it goes to. */
async function assertMayMakeJob(c: Context, planProjectId: string | null) {
  const workspaceId: string = c.get("workspaceId");
  const projectId = await newJobProject(
    db,
    workspaceId,
    planProjectId ?? undefined,
  );
  await assertProjectPermission(
    c,
    projectId,
    { service_job: ["create"], task: ["create"] },
    {
      notFound: "Project not found",
      forbidden: "Your role can't create tasks in this project",
    },
  );
}

/** The same question, answered; no project set for jobs is a no. */
async function mayMakeJob(c: Context, planProjectId: string | null) {
  try {
    await assertMayMakeJob(c, planProjectId);
    return true;
  } catch (error) {
    if (error instanceof HTTPException) return false;
    throw error;
  }
}

const callOf = (c: Context) => ({
  workspaceId: c.get("workspaceId") as string,
  userId: c.get("userId") as string,
});

const servicePlan = apiRouter<Variables>()
  .openapi(listRoute, async (c) =>
    c.json(await listPlans(await readerOf(c), c.req.valid("query")), 200),
  )
  .openapi(createPlanRoute, async (c) => {
    const input = c.req.valid("json");
    if (input.projectId) {
      await assertProjectPermission(
        c,
        input.projectId,
        { service_job: ["create"] },
        {
          notFound: "Project not found",
          forbidden: "Your role can't make jobs in this project",
        },
      );
    }
    const id = await createPlan(callOf(c), input);
    return c.json(await planOut(c, id), 201);
  })
  .openapi(updatePlanRoute, async (c) => {
    const { planId } = c.req.valid("param");
    const input = c.req.valid("json");
    if (input.projectId) {
      await assertProjectPermission(
        c,
        input.projectId,
        { service_job: ["create"] },
        {
          notFound: "Project not found",
          forbidden: "Your role can't make jobs in this project",
        },
      );
    }
    await updatePlan(callOf(c), planId, input);
    return c.json(await planOut(c, planId), 200);
  })
  .openapi(deletePlanRoute, async (c) => {
    const { planId } = c.req.valid("param");
    await deletePlan(callOf(c), planId);
    return c.body(null, 204);
  })
  .openapi(runRoute, async (c) => {
    const { planId } = c.req.valid("param");
    const call = callOf(c);
    const plan = await loadPlan(db, call.workspaceId, planId);
    await assertMayMakeJob(c, plan.projectId);
    const run = await runPlan({
      ...call,
      planId,
      force: true,
      idempotencyKey: c.req.valid("json").idempotencyKey,
    });
    return c.json(
      run.made
        ? { made: true, jobId: run.jobId, number: run.number }
        : { made: false, jobId: null, number: null },
      200,
    );
  })
  .openapi(meterRoute, async (c) => {
    const { unitId } = c.req.valid("param");
    const call = callOf(c);
    const reading = await readMeter(call, unitId, c.req.valid("json"));
    let jobs: { id: string; number: string }[] = [];
    try {
      jobs = await checkUnitPlans(call, unitId, (projectId) =>
        mayMakeJob(c, projectId),
      );
    } catch (error) {
      console.error(
        "Plans after a meter reading:",
        error instanceof Error ? error.message : error,
      );
    }
    return c.json(
      {
        meterHours: reading.meterHours,
        meterReadOn: reading.meterReadOn,
        jobs,
      },
      200,
    );
  });

export default servicePlan;

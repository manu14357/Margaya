import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { requirePeopleApp } from "../people/platform";
import { workspaceParam } from "../people/schema";
import { requestHiddenProjectIds } from "../project/visibility";
import { assertProjectPermission } from "../utils/project-permission-probe";
import {
  hasWorkspacePermission,
  requireWorkspacePermission,
} from "../utils/require-workspace-permission";
import { getWorkspaceTimezone } from "../utils/timezone";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { isWorkspaceAppEnabled } from "../workspace-app/gate";
import {
  contractorCreatedSchema,
  contractorDetailSchema,
  contractorListSchema,
  contractorOkSchema,
  taskContractorListSchema,
} from "./response";
import {
  contractorParam,
  contractorSkillParam,
  createContractorBody,
  linkTaskContractorBody,
  listContractorsQuery,
  setContractorSkillBody,
  taskContractorParam,
  taskParam,
  updateContractorBody,
} from "./schema";
import {
  contractorDetail,
  createContractor,
  deleteContractor,
  linkTaskContractor,
  listContractors,
  listTaskContractors,
  removeContractorSkill,
  setContractorSkill,
  type TaskKind,
  taskForContractors,
  unlinkTaskContractor,
  updateContractor,
} from "./service";
import { CONTRACTOR_NOT_FOUND } from "./types";
import "./audit";

// Contractors and partners, mounted on the People router (/people). They
// need the People app; reading them needs people:read, keeping them
// people:update. On a maintenance order or a service job, the caller also
// needs that record's own right in the task's project; a project they can't
// see answers 404.

const TAGS = ["Contractors"];
type Variables = BaseVariables & { workspaceId: string };

const READ = { people: ["read"] };
const UPDATE = { people: ["update"] };
const access = (permission: Record<string, string[]>) => [
  workspaceAccess.fromParam(),
  requireWorkspacePermission(permission),
  requirePeopleApp(),
];
const json = <Schema>(schema: Schema) => ({
  required: true,
  content: { "application/json": { schema } },
});
const denied = (permission: string) =>
  errorResponse(
    `Missing ${permission}, or the People app is off in this workspace`,
  );
const callerOf = (c: Context) => ({
  workspaceId: c.get("workspaceId") as string,
  userId: c.get("userId") as string,
});
const keepsPeople = (c: Context) => hasWorkspacePermission(c, UPDATE);

const TASK_RIGHTS: Record<
  TaskKind,
  { app: "maintenance" | "service"; resource: string }
> = {
  maintenance_order: { app: "maintenance", resource: "maintenance" },
  service_job: { app: "service", resource: "service_job" },
};

/** The order or job behind the task, checked for its app and the caller's right. */
async function taskFor(c: Context, taskId: string, action: "read" | "update") {
  const workspaceId = c.get("workspaceId") as string;
  const task = await taskForContractors(workspaceId, taskId);
  const { kind } = task;
  if (!kind) {
    // A task in a project the caller can't see answers like an unknown one.
    await assertProjectPermission(
      c,
      task.projectId,
      { task: ["read"] },
      {
        notFound: "Task not found",
        forbidden: "Missing task:read in the task's project",
      },
    );
    throw new HTTPException(422, {
      message: "Contractors go on maintenance orders and service jobs only",
    });
  }
  const rights = TASK_RIGHTS[kind];
  if (!(await isWorkspaceAppEnabled(workspaceId, rights.app))) {
    throw new HTTPException(404, { message: "Task not found" });
  }
  await assertProjectPermission(
    c,
    task.projectId,
    { [rights.resource]: [action] },
    {
      notFound: "Task not found",
      forbidden: `Missing ${rights.resource}:${action} in the task's project`,
    },
  );
  return { ...task, kind };
}

const listRoute = createRoute({
  method: "get",
  operationId: "listContractors",
  path: "/{workspaceId}/contractors",
  tags: TAGS,
  summary: "List contractors and partners",
  description:
    "Active contractors and partners by name, with their skills and whether they are let in on site today. Email and phone only with people:update. Needs people:read.",
  middleware: access(READ),
  request: { params: workspaceParam, query: listContractorsQuery },
  responses: {
    200: jsonResponse("The contractors", contractorListSchema),
    403: denied("people:read"),
  },
});

const createRouteDef = createRoute({
  method: "post",
  operationId: "createContractor",
  path: "/{workspaceId}/contractors",
  tags: TAGS,
  summary: "Add a contractor or partner",
  description:
    "Somebody who works here without being a member. Access dates are both included. Needs people:update.",
  middleware: access(UPDATE),
  request: { params: workspaceParam, body: json(createContractorBody) },
  responses: {
    201: jsonResponse("The new contractor", contractorCreatedSchema),
    400: errorResponse("An invalid field"),
    403: denied("people:update"),
    404: errorResponse("The site was not found"),
    422: errorResponse("Access ends before it starts"),
  },
});

const getRoute = createRoute({
  method: "get",
  operationId: "getContractor",
  path: "/{workspaceId}/contractors/{contractorId}",
  tags: TAGS,
  summary: "Get a contractor",
  description:
    "A contractor with their skills and the maintenance orders and service jobs they are on that the caller may see. Email, phone and notes only with people:update. Needs people:read.",
  middleware: access(READ),
  request: { params: contractorParam },
  responses: {
    200: jsonResponse("The contractor", contractorDetailSchema),
    403: denied("people:read"),
    404: errorResponse(CONTRACTOR_NOT_FOUND),
  },
});

const updateRouteDef = createRoute({
  method: "patch",
  operationId: "updateContractor",
  path: "/{workspaceId}/contractors/{contractorId}",
  tags: TAGS,
  summary: "Update a contractor",
  description:
    "Changes the fields sent; active false makes the contractor inactive and true active again. Needs people:update.",
  middleware: access(UPDATE),
  request: { params: contractorParam, body: json(updateContractorBody) },
  responses: {
    200: jsonResponse("The contractor", contractorDetailSchema),
    400: errorResponse("An invalid field"),
    403: denied("people:update"),
    404: errorResponse("The contractor or the site was not found"),
    422: errorResponse("Access ends before it starts"),
  },
});

const deleteRouteDef = createRoute({
  method: "delete",
  operationId: "deleteContractor",
  path: "/{workspaceId}/contractors/{contractorId}",
  tags: TAGS,
  summary: "Delete a contractor",
  description:
    "Only a contractor who was never on an order, a job or a tool checkout; otherwise 409, and make them inactive instead. Needs people:update.",
  middleware: access(UPDATE),
  request: { params: contractorParam },
  responses: {
    200: jsonResponse("Deleted", contractorOkSchema),
    403: denied("people:update"),
    404: errorResponse(CONTRACTOR_NOT_FOUND),
    409: errorResponse("The contractor has history; make them inactive"),
  },
});

const setSkillRoute = createRoute({
  method: "put",
  operationId: "setContractorSkill",
  path: "/{workspaceId}/contractors/{contractorId}/skills",
  tags: TAGS,
  summary: "Give a contractor a skill",
  description:
    "Gives the skill, or changes the last day and note of one they hold. Needs people:update.",
  middleware: access(UPDATE),
  request: { params: contractorParam, body: json(setContractorSkillBody) },
  responses: {
    200: jsonResponse("The contractor", contractorDetailSchema),
    400: errorResponse("An invalid field or too many skills"),
    403: denied("people:update"),
    404: errorResponse("The contractor or the skill was not found"),
  },
});

const removeSkillRoute = createRoute({
  method: "delete",
  operationId: "removeContractorSkill",
  path: "/{workspaceId}/contractors/{contractorId}/skills/{skillId}",
  tags: TAGS,
  summary: "Take a skill away from a contractor",
  description:
    "Answers 404 when the contractor does not have the skill. Needs people:update.",
  middleware: access(UPDATE),
  request: { params: contractorSkillParam },
  responses: {
    200: jsonResponse("The contractor", contractorDetailSchema),
    403: denied("people:update"),
    404: errorResponse("The contractor doesn't hold this skill"),
  },
});

const taskListRoute = createRoute({
  method: "get",
  operationId: "listTaskContractors",
  path: "/{workspaceId}/tasks/{taskId}/contractors",
  tags: TAGS,
  summary: "Contractors on a maintenance order or service job",
  description:
    "With warnings when one is inactive or not let in today or on the planned day; never a block. Needs people:read and maintenance:read (an order) or service_job:read (a job) in the task's project.",
  middleware: access(READ),
  request: { params: taskParam },
  responses: {
    200: jsonResponse("The contractors on the task", taskContractorListSchema),
    403: denied("people:read, or the order's or job's read right"),
    404: errorResponse("Task not found"),
    422: errorResponse("The task is not a maintenance order or service job"),
  },
});

const taskLinkRoute = createRoute({
  method: "post",
  operationId: "addTaskContractor",
  path: "/{workspaceId}/tasks/{taskId}/contractors",
  tags: TAGS,
  summary: "Put a contractor on a maintenance order or service job",
  description:
    "Adding one already there changes nothing. Inactive contractors are refused (422). Needs people:read and maintenance:update (an order) or service_job:update (a job).",
  middleware: access(READ),
  request: { params: taskParam, body: json(linkTaskContractorBody) },
  responses: {
    200: jsonResponse("The contractors on the task", taskContractorListSchema),
    400: errorResponse("An invalid field"),
    403: denied("people:read, or the order's or job's update right"),
    404: errorResponse("The task or the contractor was not found"),
    422: errorResponse("Not an order or job, or the contractor is inactive"),
  },
});

const taskUnlinkRoute = createRoute({
  method: "delete",
  operationId: "removeTaskContractor",
  path: "/{workspaceId}/tasks/{taskId}/contractors/{contractorId}",
  tags: TAGS,
  summary: "Take a contractor off a maintenance order or service job",
  description:
    "Answers 404 when the contractor is not on the task. Needs people:read and maintenance:update (an order) or service_job:update (a job).",
  middleware: access(READ),
  request: { params: taskContractorParam },
  responses: {
    200: jsonResponse("The contractors on the task", taskContractorListSchema),
    403: denied("people:read, or the order's or job's update right"),
    404: errorResponse("The task, or the contractor on it, was not found"),
    422: errorResponse("The task is not a maintenance order or service job"),
  },
});

async function detail(c: Context, contractorId: string) {
  return contractorDetail(
    c.get("workspaceId") as string,
    contractorId,
    await keepsPeople(c),
    await requestHiddenProjectIds(c),
  );
}

async function taskList(
  c: Context,
  task: { id: string; planned: Date | null },
) {
  const workspaceId = c.get("workspaceId") as string;
  return listTaskContractors(
    workspaceId,
    task,
    await getWorkspaceTimezone(workspaceId),
    await keepsPeople(c),
  );
}

const router = apiRouter<Variables>()
  .openapi(listRoute, async (c) =>
    c.json(
      await listContractors(
        c.get("workspaceId"),
        c.req.valid("query"),
        await keepsPeople(c),
      ),
      200,
    ),
  )
  .openapi(createRouteDef, async (c) => {
    const id = await createContractor(callerOf(c), c.req.valid("json"));
    return c.json({ id }, 201);
  })
  .openapi(getRoute, async (c) =>
    c.json(await detail(c, c.req.valid("param").contractorId), 200),
  )
  .openapi(updateRouteDef, async (c) => {
    const { contractorId } = c.req.valid("param");
    await updateContractor(callerOf(c), contractorId, c.req.valid("json"));
    return c.json(await detail(c, contractorId), 200);
  })
  .openapi(deleteRouteDef, async (c) => {
    await deleteContractor(callerOf(c), c.req.valid("param").contractorId);
    return c.json({ success: true as const }, 200);
  })
  .openapi(setSkillRoute, async (c) => {
    const { contractorId } = c.req.valid("param");
    await setContractorSkill(callerOf(c), contractorId, c.req.valid("json"));
    return c.json(await detail(c, contractorId), 200);
  })
  .openapi(removeSkillRoute, async (c) => {
    const { contractorId, skillId } = c.req.valid("param");
    await removeContractorSkill(callerOf(c), contractorId, skillId);
    return c.json(await detail(c, contractorId), 200);
  })
  .openapi(taskListRoute, async (c) => {
    const task = await taskFor(c, c.req.valid("param").taskId, "read");
    return c.json(await taskList(c, task), 200);
  })
  .openapi(taskLinkRoute, async (c) => {
    const task = await taskFor(c, c.req.valid("param").taskId, "update");
    await linkTaskContractor(
      callerOf(c),
      task,
      c.req.valid("json").contractorId,
    );
    return c.json(await taskList(c, task), 200);
  })
  .openapi(taskUnlinkRoute, async (c) => {
    const { taskId, contractorId } = c.req.valid("param");
    const task = await taskFor(c, taskId, "update");
    await unlinkTaskContractor(callerOf(c), task, contractorId);
    return c.json(await taskList(c, task), 200);
  });

export default router;

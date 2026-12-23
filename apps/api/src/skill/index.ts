import type { Context, Next } from "hono";
import db from "../database";
import { csvFile } from "../lot/csv-file";
import {
  type ApiKey,
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { peopleReader } from "../people/access";
import { departmentTreeIds } from "../people/departments";
import { requirePeopleApp } from "../people/platform";
import { createdSchema, deletedSchema } from "../people/response";
import { workspaceParam } from "../people/schema";
import { MAX_IMPORT_BYTES, PERSON_NOT_FOUND } from "../people/types";
import { recordImportReportSchema } from "../record-import";
import { boundedRequestBody } from "../utils/bounded-request-body";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { operationAccess } from "../work-order/access";
import { canSeeMemberEmails } from "../workspace/member-emails";
import { exportSkills, importSkills } from "./csv";
import {
  expiringSkills,
  grantSkill,
  HOLDER_NOT_FOUND,
  MATRIX_PEOPLE,
  personSkills,
  removeHolder,
  skillHolders,
  skillMatrix,
} from "./holders";
import {
  grantPass,
  OPERATION_NOT_FOUND,
  operationSkills,
  PASS_NOT_FOUND,
  removePass,
} from "./passes";
import {
  grantedSchema,
  heldSkillListSchema,
  operationSkillsSchema,
  skillDetailSchema,
  skillListSchema,
  skillMatrixSchema,
} from "./response";
import {
  createSkillBody,
  grantBody,
  holderParam,
  importBody,
  matrixQuery,
  operationParam,
  passBody,
  passParam,
  personParam,
  requirementBody,
  requirementParam,
  skillParam,
  updateSkillBody,
} from "./schema";
import {
  createSkill,
  deleteSkill,
  listSkills,
  REQUIREMENT_NOT_FOUND,
  removeRequirement,
  SKILL_NOT_FOUND,
  setRequirement,
  skillDetail,
  updateSkill,
} from "./skills";
import "./records";

// Skills, who has them, what asks for them and who was let through without.
// Mounted under /people; every route needs the People app on.

const TAGS = ["People"];
type Variables = BaseVariables & { workspaceId: string; projectId: string };

const access = (permission: Record<string, string[]>) => [
  workspaceAccess.fromParam(),
  requireWorkspacePermission(permission),
  requirePeopleApp(),
];
const READ = { skill: ["read"] };
const UPDATE = { skill: ["update"] };

/** A person always sees their own skills; a key still needs its scope. */
async function ownOrSkillRead(c: Context, next: Next) {
  const scope = (c.get("apiKey") as ApiKey | undefined)?.permissions;
  const inScope = !scope || scope.skill?.includes("read");
  if (inScope && c.req.param("userId") === c.get("userId")) return next();
  return requireWorkspacePermission(READ)(c, next);
}

/** The operation's order, if the caller sees its project. */
const onOperation = (permission: Record<string, string[]>) => [
  operationAccess(),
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
const invalid = errorResponse("An invalid field");
const gone = errorResponse(SKILL_NOT_FOUND);

const callerOf = (c: Context) => ({
  workspaceId: c.get("workspaceId") as string,
  userId: c.get("userId") as string,
});

const listRoute = createRoute({
  method: "get",
  operationId: "listSkills",
  path: "/{workspaceId}/skills",
  tags: TAGS,
  summary: "List skills",
  description:
    "Every skill with how many people may work with it today and how many run out soon or have run out, and the processes that ask for a skill while none is tied to them. Needs skill:read.",
  middleware: access(READ),
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The skills", skillListSchema),
    403: denied("skill:read"),
  },
});

const createSkillRoute = createRoute({
  method: "post",
  operationId: "createSkill",
  path: "/{workspaceId}/skills",
  tags: TAGS,
  summary: "Create a skill",
  description: "Needs skill:update.",
  middleware: access(UPDATE),
  request: { params: workspaceParam, body: json(createSkillBody) },
  responses: {
    200: jsonResponse("The new skill", createdSchema),
    400: invalid,
    403: denied("skill:update"),
    404: errorResponse("Process not found"),
    409: errorResponse("The name is taken"),
    422: errorResponse("The workspace has as many skills as it can"),
  },
});

const matrixRoute = createRoute({
  method: "get",
  operationId: "getSkillMatrix",
  path: "/{workspaceId}/skills/matrix",
  tags: TAGS,
  summary: "Get the skill matrix",
  description: `Everyone against every active skill, with levels and last days; at most ${MATRIX_PEOPLE} people. Needs skill:read.`,
  middleware: access(READ),
  request: { params: workspaceParam, query: matrixQuery },
  responses: {
    200: jsonResponse("The matrix", skillMatrixSchema),
    403: denied("skill:read"),
  },
});

const expiringRoute = createRoute({
  method: "get",
  operationId: "listExpiringSkills",
  path: "/{workspaceId}/skills/expiring",
  tags: TAGS,
  summary: "List skills that run out",
  description:
    "Who has a skill that runs out within the notice days, or already has, the earliest first. Needs skill:read.",
  middleware: access(READ),
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The skills", heldSkillListSchema),
    403: denied("skill:read"),
  },
});

const exportRoute = createRoute({
  method: "get",
  operationId: "exportSkills",
  path: "/{workspaceId}/skills/export",
  tags: TAGS,
  summary: "Export who has which skill as CSV",
  description:
    "One row per person and skill, with the columns the import reads. Notes only where the caller may see them. Needs skill:read.",
  middleware: access(READ),
  request: { params: workspaceParam },
  responses: {
    200: {
      description: "The CSV file",
      content: { "text/csv": { schema: { type: "string" as const } } },
    },
    403: denied("skill:read"),
  },
});

const importRoute = createRoute({
  method: "post",
  operationId: "importSkills",
  path: "/{workspaceId}/skills/import",
  tags: TAGS,
  summary: "Import who has which skill from CSV",
  description:
    "One row per person (email) and skill (name). Gives, renews and corrects; it never takes a skill away. The whole file is checked first and nothing is written while any row has a problem; dryRun only reports. Needs skill:update.",
  middleware: [
    workspaceAccess.fromParam(),
    boundedRequestBody(MAX_IMPORT_BYTES * 2 + 4096),
    requireWorkspacePermission(UPDATE),
    requirePeopleApp(),
  ] as const,
  request: { params: workspaceParam, body: json(importBody) },
  responses: {
    200: jsonResponse(
      "What was, or would be, written",
      recordImportReportSchema,
    ),
    403: denied("skill:update"),
    413: errorResponse("The file is too large"),
  },
});

const getRoute = createRoute({
  method: "get",
  operationId: "getSkill",
  path: "/{workspaceId}/skills/{skillId}",
  tags: TAGS,
  summary: "Get a skill",
  description:
    "The skill with the work centers and items that ask for it. Needs skill:read.",
  middleware: access(READ),
  request: { params: skillParam },
  responses: {
    200: jsonResponse("The skill", skillDetailSchema),
    403: denied("skill:read"),
    404: gone,
  },
});

const updateRoute = createRoute({
  method: "patch",
  operationId: "updateSkill",
  path: "/{workspaceId}/skills/{skillId}",
  tags: TAGS,
  summary: "Update a skill",
  description:
    "Changes the fields sent. A new validity counts from the next training on. A skill that is turned off asks for nothing. Needs skill:update.",
  middleware: access(UPDATE),
  request: { params: skillParam, body: json(updateSkillBody) },
  responses: {
    200: jsonResponse("The skill", skillDetailSchema),
    400: invalid,
    403: denied("skill:update"),
    404: gone,
    409: errorResponse("The name is taken"),
  },
});

const deleteRoute = createRoute({
  method: "delete",
  operationId: "deleteSkill",
  path: "/{workspaceId}/skills/{skillId}",
  tags: TAGS,
  summary: "Delete a skill",
  description:
    "Only one nobody has and no work asks for (409); others are turned off. Needs skill:update.",
  middleware: access(UPDATE),
  request: { params: skillParam },
  responses: {
    200: jsonResponse("The skill was deleted", deletedSchema),
    403: denied("skill:update"),
    404: gone,
    409: errorResponse("The skill is in use"),
  },
});

const requirementRoute = createRoute({
  method: "put",
  operationId: "setSkillRequirement",
  path: "/{workspaceId}/skills/{skillId}/requirements",
  tags: TAGS,
  summary: "Ask for a skill at a work center or for an item",
  description:
    "Everyone who works there, or on the item, then needs the skill at this level. The same place again is changed. Needs skill:update.",
  middleware: access(UPDATE),
  request: { params: skillParam, body: json(requirementBody) },
  responses: {
    200: jsonResponse("The skill", skillDetailSchema),
    400: invalid,
    403: denied("skill:update"),
    404: errorResponse("The skill, work center or item was not found"),
  },
});

const removeRequirementRoute = createRoute({
  method: "delete",
  operationId: "removeSkillRequirement",
  path: "/{workspaceId}/skills/{skillId}/requirements/{requirementId}",
  tags: TAGS,
  summary: "Stop asking for a skill",
  description: "Needs skill:update.",
  middleware: access(UPDATE),
  request: { params: requirementParam },
  responses: {
    200: jsonResponse("The skill", skillDetailSchema),
    403: denied("skill:update"),
    404: errorResponse(REQUIREMENT_NOT_FOUND),
  },
});

const holdersRoute = createRoute({
  method: "get",
  operationId: "listSkillHolders",
  path: "/{workspaceId}/skills/{skillId}/people",
  tags: TAGS,
  summary: "List who has a skill",
  description:
    "Level and dates for everyone with skill:read. The note and the number of certificate files are null except for the person, their managers and skill:update. Certificates are files of the record type member_skill, under the id of each row.",
  middleware: access(READ),
  request: { params: skillParam },
  responses: {
    200: jsonResponse("Who has it", heldSkillListSchema),
    403: denied("skill:read"),
    404: gone,
  },
});

const grantRoute = createRoute({
  method: "post",
  operationId: "giveSkill",
  path: "/{workspaceId}/skills/{skillId}/people",
  tags: TAGS,
  summary: "Give or renew a skill",
  description:
    "For one or many people at once. Somebody who has it already is renewed. Needs skill:update.",
  middleware: access(UPDATE),
  request: { params: skillParam, body: json(grantBody) },
  responses: {
    200: jsonResponse("How many were given and renewed", grantedSchema),
    400: invalid,
    403: denied("skill:update"),
    404: errorResponse("The skill or a person was not found"),
  },
});

const removeRoute = createRoute({
  method: "delete",
  operationId: "removeSkillHolder",
  path: "/{workspaceId}/skills/{skillId}/people/{userId}",
  tags: TAGS,
  summary: "Take a skill away from a person",
  description:
    "Its certificate files go as well. Work already done stays. Needs skill:update.",
  middleware: access(UPDATE),
  request: { params: holderParam },
  responses: {
    200: jsonResponse("The skill was taken away", deletedSchema),
    403: denied("skill:update"),
    404: errorResponse(HOLDER_NOT_FOUND),
  },
});

const personRoute = createRoute({
  method: "get",
  operationId: "listPersonSkills",
  path: "/{workspaceId}/people/{userId}/skills",
  tags: TAGS,
  summary: "List the skills of a person",
  description: "As who has a skill. Needs skill:read, except for one's own.",
  middleware: [workspaceAccess.fromParam(), ownOrSkillRead, requirePeopleApp()],
  request: { params: personParam },
  responses: {
    200: jsonResponse("The skills", heldSkillListSchema),
    403: denied("skill:read"),
    404: errorResponse(PERSON_NOT_FOUND),
  },
});

const operationRoute = createRoute({
  method: "get",
  operationId: "getOperationSkills",
  path: "/{workspaceId}/operations/{operationId}/skills",
  tags: TAGS,
  summary: "Get the skills an operation asks for",
  description:
    "What its process, work center, item and routing ask for, who may do it today, and who was let through. Needs skill:read and access to the order's project.",
  middleware: onOperation(READ),
  request: { params: operationParam },
  responses: {
    200: jsonResponse("What it asks for", operationSkillsSchema),
    403: denied("skill:read"),
    404: errorResponse(OPERATION_NOT_FOUND),
  },
});

const passRoute = createRoute({
  method: "post",
  operationId: "grantSkillPass",
  path: "/{workspaceId}/operations/{operationId}/skill-passes",
  tags: TAGS,
  summary: "Let a person work without the skill",
  description:
    "One person, one operation, with a reason. The history of the order says who let whom. Needs skill:update.",
  middleware: onOperation(UPDATE),
  request: { params: operationParam, body: json(passBody) },
  responses: {
    200: jsonResponse("What the operation asks for", operationSkillsSchema),
    400: invalid,
    403: denied("skill:update"),
    404: errorResponse("The operation or the person was not found"),
    422: errorResponse("The operation is finished"),
  },
});

const removePassRoute = createRoute({
  method: "delete",
  operationId: "removeSkillPass",
  path: "/{workspaceId}/operations/{operationId}/skill-passes/{userId}",
  tags: TAGS,
  summary: "Take back a pass",
  description:
    "The person then needs the skill for what is left to do. Needs skill:update.",
  middleware: onOperation(UPDATE),
  request: { params: passParam },
  responses: {
    200: jsonResponse("What the operation asks for", operationSkillsSchema),
    403: denied("skill:update"),
    404: errorResponse(PASS_NOT_FOUND),
  },
});

const removed = { success: true as const };

const router = apiRouter<Variables>()
  .openapi(listRoute, async (c) =>
    c.json(await listSkills(c.req.valid("param").workspaceId), 200),
  )
  .openapi(createSkillRoute, async (c) =>
    c.json({ id: await createSkill(callerOf(c), c.req.valid("json")) }, 200),
  )
  .openapi(matrixRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const { departmentId, ...query } = c.req.valid("query");
    return c.json(
      await skillMatrix(workspaceId, {
        ...query,
        ...(departmentId && {
          departmentIds: await departmentTreeIds(db, workspaceId, departmentId),
        }),
      }),
      200,
    );
  })
  .openapi(expiringRoute, async (c) =>
    c.json({ held: await expiringSkills(await peopleReader(c)) }, 200),
  )
  .openapi(exportRoute, async (c) =>
    csvFile(
      "skills",
      await exportSkills(await peopleReader(c), await canSeeMemberEmails(c)),
      false,
    ),
  )
  .openapi(importRoute, async (c) =>
    c.json(await importSkills({ ...callerOf(c), ...c.req.valid("json") }), 200),
  )
  .openapi(getRoute, async (c) => {
    const { workspaceId, skillId } = c.req.valid("param");
    return c.json(await skillDetail(workspaceId, skillId), 200);
  })
  .openapi(updateRoute, async (c) => {
    const { workspaceId, skillId } = c.req.valid("param");
    await updateSkill(callerOf(c), skillId, c.req.valid("json"));
    return c.json(await skillDetail(workspaceId, skillId), 200);
  })
  .openapi(deleteRoute, async (c) => {
    await deleteSkill(callerOf(c), c.req.valid("param").skillId);
    return c.json(removed, 200);
  })
  .openapi(requirementRoute, async (c) => {
    const { workspaceId, skillId } = c.req.valid("param");
    await setRequirement(callerOf(c), skillId, c.req.valid("json"));
    return c.json(await skillDetail(workspaceId, skillId), 200);
  })
  .openapi(removeRequirementRoute, async (c) => {
    const { workspaceId, skillId, requirementId } = c.req.valid("param");
    await removeRequirement(callerOf(c), skillId, requirementId);
    return c.json(await skillDetail(workspaceId, skillId), 200);
  })
  .openapi(holdersRoute, async (c) =>
    c.json(
      {
        held: await skillHolders(
          await peopleReader(c),
          c.req.valid("param").skillId,
        ),
      },
      200,
    ),
  )
  .openapi(grantRoute, async (c) => {
    const { userIds, ...grant } = c.req.valid("json");
    return c.json(
      await grantSkill(
        callerOf(c),
        c.req.valid("param").skillId,
        userIds,
        grant,
      ),
      200,
    );
  })
  .openapi(removeRoute, async (c) => {
    const { skillId, userId } = c.req.valid("param");
    await removeHolder(callerOf(c), skillId, userId);
    return c.json(removed, 200);
  })
  .openapi(personRoute, async (c) =>
    c.json(
      {
        held: await personSkills(
          await peopleReader(c),
          c.req.valid("param").userId,
        ),
      },
      200,
    ),
  )
  .openapi(operationRoute, async (c) =>
    c.json(
      await operationSkills(
        await peopleReader(c),
        c.req.valid("param").operationId,
      ),
      200,
    ),
  )
  .openapi(passRoute, async (c) => {
    const { operationId } = c.req.valid("param");
    await grantPass(
      { ...callerOf(c), projectId: c.get("projectId") },
      operationId,
      c.req.valid("json"),
    );
    return c.json(
      await operationSkills(await peopleReader(c), operationId),
      200,
    );
  })
  .openapi(removePassRoute, async (c) => {
    const { operationId, userId } = c.req.valid("param");
    await removePass(
      { ...callerOf(c), projectId: c.get("projectId") },
      operationId,
      userId,
    );
    return c.json(
      await operationSkills(await peopleReader(c), operationId),
      200,
    );
  });

export default router;

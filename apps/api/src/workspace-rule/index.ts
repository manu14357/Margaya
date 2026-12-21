import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import {
  createWorkspaceRule,
  deleteWorkspaceRule,
  listWorkspaceRuleRuns,
  listWorkspaceRules,
  retryWorkspaceRuleRun,
  updateWorkspaceRule,
} from "./controllers";
import {
  automationTemplateListSchema,
  deletedWorkspaceRuleSchema,
  workspaceRuleListSchema,
  workspaceRuleRunListSchema,
  workspaceRuleRunSchema,
  workspaceRuleSchema,
} from "./response";
import {
  createWorkspaceRuleBody,
  switchOnTemplateBody,
  updateWorkspaceRuleBody,
  workspaceRuleParam,
  workspaceRuleRunParam,
  workspaceRuleRunsQuery,
  workspaceRuleTemplateParam,
  workspaceRuleWorkspaceParam,
} from "./schema";
import "./subscribers";
import { listAutomationTemplates, switchOnTemplate } from "./templates";

// Workspace automation rules (owner decision D9): Settings → Workspace →
// Automation. Every route needs workspace:manage_settings. Project rules
// (automation-rule/) are separate and unchanged.

const TAGS = ["Workspace"];
const manage = [
  workspaceAccess.fromParam("workspaceId"),
  requireWorkspacePermission({ workspace: ["manage_settings"] }),
] as const;

const RULE_DESCRIPTION =
  "A workspace rule reacts to module records: an NCR raised or closed (Quality), an inspection failed (optionally only with a critical item failed), a maintenance order raised with impact down or set to down, or completed (Maintenance), an item's method activated or a change request released (Items). Quality and inspection triggers can be limited to projects. Its actions (create a task in a project, optionally linked to the record; notify people or workspace roles; set the priority, due date or status of the record's own task) go through the same code as a person's change and act as the system actor Automation. Every run uses the rights of whoever last saved the rule: it is skipped (NO_RULE_OWNER) once they lose workspace:manage_settings and (RECORD_HIDDEN) when they may not see the record; notify reaches only people who may see it. A rule is a list of actions run in order, or a canvas (flow): condition steps that split into yes and no paths (project, title, own task, task priority, weekday), wait steps that pause the run for minutes up to 30 days, and action steps (also assign the record's task). Each run keeps every step's result; a rule that fails 5 times in a row turns itself off and tells whoever last saved it. A trigger of a module that is off never fires. Project rules run first and are not changed; chains across both kinds of rules stop after 3 rules, a rule never re-triggers itself, and a rule runs at most 30 times a minute.";

const listRoute = createRoute({
  method: "get",
  operationId: "listWorkspaceRules",
  path: "/{workspaceId}",
  tags: TAGS,
  summary: "List workspace automation rules",
  description: `The workspace's automation rules, oldest first, with run counters. ${RULE_DESCRIPTION}`,
  middleware: [...manage] as const,
  request: { params: workspaceRuleWorkspaceParam },
  responses: {
    200: jsonResponse("The rules", workspaceRuleListSchema),
    403: errorResponse(
      "No workspace access, or missing workspace:manage_settings",
    ),
  },
});

const createRuleRoute = createRoute({
  method: "post",
  operationId: "createWorkspaceRule",
  path: "/{workspaceId}",
  tags: TAGS,
  summary: "Create a workspace automation rule",
  description: `Projects must be live projects of the workspace you can see, people members of it, roles its roles, and texts may use only {{record.number}}, {{record.title}}, {{rule.name}} and {{today}}. A Create task action acts for whoever saves the rule: they (and their API key) need task:create in its project. At most 100 rules per workspace. ${RULE_DESCRIPTION}`,
  middleware: [...manage] as const,
  request: {
    params: workspaceRuleWorkspaceParam,
    body: {
      required: true,
      content: { "application/json": { schema: createWorkspaceRuleBody } },
    },
  },
  responses: {
    200: jsonResponse("The new rule", workspaceRuleSchema),
    400: errorResponse(
      "Invalid rule, or it names something outside the workspace",
    ),
    403: errorResponse(
      "No workspace access, missing workspace:manage_settings, or a Create task action without task:create in its project",
    ),
  },
});

const updateRuleRoute = createRoute({
  method: "patch",
  operationId: "updateWorkspaceRule",
  path: "/{workspaceId}/{ruleId}",
  tags: TAGS,
  summary: "Update or toggle a workspace automation rule",
  description:
    "Change a rule's name, trigger or actions, or turn it on or off with `enabled`. Turning a rule off or renaming it always works and keeps it acting for the same person; anything else checks the rule again and makes you the person it acts for.",
  middleware: [...manage] as const,
  request: {
    params: workspaceRuleParam,
    body: {
      required: true,
      content: { "application/json": { schema: updateWorkspaceRuleBody } },
    },
  },
  responses: {
    200: jsonResponse("The rule after the change", workspaceRuleSchema),
    400: errorResponse(
      "Invalid rule, or it names something outside the workspace",
    ),
    403: errorResponse(
      "No workspace access, missing workspace:manage_settings, or a Create task action without task:create in its project",
    ),
    404: errorResponse("Rule not found"),
  },
});

const deleteRuleRoute = createRoute({
  method: "delete",
  operationId: "deleteWorkspaceRule",
  path: "/{workspaceId}/{ruleId}",
  tags: TAGS,
  summary: "Delete a workspace automation rule",
  description: "Deletes the rule and its run history.",
  middleware: [...manage] as const,
  request: { params: workspaceRuleParam },
  responses: {
    200: jsonResponse("The deleted rule", deletedWorkspaceRuleSchema),
    403: errorResponse(
      "No workspace access, or missing workspace:manage_settings",
    ),
    404: errorResponse("Rule not found"),
  },
});

const runsRoute = createRoute({
  method: "get",
  operationId: "listWorkspaceRuleRuns",
  path: "/{workspaceId}/runs",
  tags: TAGS,
  summary: "List workspace automation runs",
  description:
    "The workspace's latest rule runs, newest first: which rule ran for which record, each action's result and the outcome, including runs a guard skipped. A record shows only while it exists and you may see it. Runs are kept for 30 days.",
  middleware: [...manage] as const,
  request: {
    params: workspaceRuleWorkspaceParam,
    query: workspaceRuleRunsQuery,
  },
  responses: {
    200: jsonResponse("The runs", workspaceRuleRunListSchema),
    403: errorResponse(
      "No workspace access, or missing workspace:manage_settings",
    ),
  },
});

const retryRoute = createRoute({
  method: "post",
  operationId: "retryWorkspaceRuleRun",
  path: "/{workspaceId}/runs/{runId}/retry",
  tags: TAGS,
  summary: "Retry a failed automation run",
  description:
    "Runs the rule again for the record of a failed or partly failed run, with the rule as it is now (also while it is off), and answers the new run. Every guard applies again: the owner's rights, the record's visibility, the rate limit. A rule turns itself off after 5 failed runs in a row; fix it, retry, then turn it on.",
  middleware: [...manage] as const,
  request: { params: workspaceRuleRunParam },
  responses: {
    200: jsonResponse("The new run", workspaceRuleRunSchema),
    403: errorResponse(
      "No workspace access, or missing workspace:manage_settings",
    ),
    404: errorResponse("Run not found"),
    409: errorResponse(
      "The run did not fail, the rule no longer fits, or the record's app is off",
    ),
  },
});

const templatesRoute = createRoute({
  method: "get",
  operationId: "listAutomationTemplates",
  path: "/{workspaceId}/templates",
  tags: TAGS,
  summary: "List ready-made automations",
  description:
    "Ready-made automations a workspace can switch on with one or two answers (people to assign or tell, or a project for new tasks), whether their app is on, and the rules already switched on from each.",
  middleware: [...manage] as const,
  request: { params: workspaceRuleWorkspaceParam },
  responses: {
    200: jsonResponse(
      "The ready-made automations",
      automationTemplateListSchema,
    ),
    403: errorResponse(
      "No workspace access, or missing workspace:manage_settings",
    ),
  },
});

const switchOnRoute = createRoute({
  method: "post",
  operationId: "switchOnAutomationTemplate",
  path: "/{workspaceId}/templates/{templateKey}",
  tags: TAGS,
  summary: "Switch on a ready-made automation",
  description:
    "Makes a normal workspace rule from the template, acting for you, with every check a rule you build yourself gets. Edit, turn off or delete it like any other rule.",
  middleware: [...manage] as const,
  request: {
    params: workspaceRuleTemplateParam,
    body: {
      required: true,
      content: { "application/json": { schema: switchOnTemplateBody } },
    },
  },
  responses: {
    200: jsonResponse("The new rule", workspaceRuleSchema),
    400: errorResponse(
      "A needed answer is missing or names something outside the workspace",
    ),
    403: errorResponse(
      "No workspace access, missing workspace:manage_settings, or a task action you may not take",
    ),
    404: errorResponse("Template not found"),
    409: errorResponse("Its app is off"),
  },
});

const workspaceRule = apiRouter<BaseVariables & { workspaceId: string }>()
  .openapi(listRoute, async (c) =>
    c.json(await listWorkspaceRules(c.req.valid("param").workspaceId), 200),
  )
  // A literal path before the {ruleId} routes.
  .openapi(runsRoute, async (c) => {
    const { ruleId, limit } = c.req.valid("query");
    return c.json(
      await listWorkspaceRuleRuns({
        workspaceId: c.req.valid("param").workspaceId,
        userId: c.get("userId"),
        ruleId,
        limit,
      }),
      200,
    );
  })
  .openapi(retryRoute, async (c) => {
    const { workspaceId, runId } = c.req.valid("param");
    return c.json(
      await retryWorkspaceRuleRun({
        workspaceId,
        runId,
        userId: c.get("userId"),
      }),
      200,
    );
  })
  .openapi(templatesRoute, async (c) =>
    c.json(
      await listAutomationTemplates(c.req.valid("param").workspaceId),
      200,
    ),
  )
  .openapi(switchOnRoute, async (c) => {
    const { workspaceId, templateKey } = c.req.valid("param");
    return c.json(
      await switchOnTemplate({
        workspaceId,
        templateKey,
        userId: c.get("userId"),
        answers: c.req.valid("json"),
        key: c.get("apiKey") ?? null,
      }),
      200,
    );
  })
  .openapi(createRuleRoute, async (c) =>
    c.json(
      await createWorkspaceRule({
        workspaceId: c.req.valid("param").workspaceId,
        userId: c.get("userId"),
        body: c.req.valid("json"),
        key: c.get("apiKey") ?? null,
      }),
      200,
    ),
  )
  .openapi(updateRuleRoute, async (c) => {
    const { workspaceId, ruleId } = c.req.valid("param");
    return c.json(
      await updateWorkspaceRule({
        workspaceId,
        ruleId,
        userId: c.get("userId"),
        patch: c.req.valid("json"),
        key: c.get("apiKey") ?? null,
      }),
      200,
    );
  })
  .openapi(deleteRuleRoute, async (c) => {
    const { workspaceId, ruleId } = c.req.valid("param");
    return c.json(await deleteWorkspaceRule({ workspaceId, ruleId }), 200);
  });

export default workspaceRule;

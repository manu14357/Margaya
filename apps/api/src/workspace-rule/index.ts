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
  updateWorkspaceRule,
} from "./controllers";
import {
  deletedWorkspaceRuleSchema,
  workspaceRuleListSchema,
  workspaceRuleRunListSchema,
  workspaceRuleSchema,
} from "./response";
import {
  createWorkspaceRuleBody,
  updateWorkspaceRuleBody,
  workspaceRuleParam,
  workspaceRuleRunsQuery,
  workspaceRuleWorkspaceParam,
} from "./schema";
import "./subscribers";

// Workspace automation rules (owner decision D9): Settings → Workspace →
// Automation. Every route needs workspace:manage_settings. Project rules
// (automation-rule/) are separate and unchanged.

const TAGS = ["Workspace"];
const manage = [
  workspaceAccess.fromParam("workspaceId"),
  requireWorkspacePermission({ workspace: ["manage_settings"] }),
] as const;

const RULE_DESCRIPTION =
  "A workspace rule reacts to module records: an NCR raised or closed (Quality), an inspection failed (optionally only with a critical item failed), a maintenance order raised with impact down or set to down, or completed (Maintenance), an item's method activated or a change request released (Items). Quality and inspection triggers can be limited to projects. Its actions (create a task in a project, optionally linked to the record; notify people or workspace roles; set the priority, due date or status of the record's own task) go through the same code as a person's change and act as the system actor Automation. Every run uses the rights of whoever last saved the rule: it is skipped (NO_RULE_OWNER) once they lose workspace:manage_settings and (RECORD_HIDDEN) when they may not see the record; notify reaches only people who may see it. A trigger of a module that is off never fires. Project rules run first and are not changed; chains across both kinds of rules stop after 3 rules, a rule never re-triggers itself, and a rule runs at most 30 times a minute.";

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

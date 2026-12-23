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
import { preflightResponses } from "../utils/posting";
import {
  hasWorkspacePermission,
  requireWorkspacePermission,
} from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import {
  createOpportunity,
  decideOpportunity,
  NO_PIPELINE,
  OPPORTUNITY_NOT_FOUND,
  opportunityDetail,
  pipelineBoard,
  pipelineRequests,
  saveOpportunity,
} from "./pipeline";
import { createPipelineProject } from "./pipeline-project";
import { opportunityFromRequest } from "./pipeline-request";
import { maySeeSalesPrices, requireSalesApp } from "./platform";
import {
  createSalesReason,
  deleteSalesReason,
  listSalesReasons,
  updateSalesReason,
} from "./reasons";
import {
  fromRequestSchema,
  opportunitySchema,
  pipelineProjectSchema,
  pipelineRequestsSchema,
  pipelineSchema,
  salesReasonsSchema,
  salesRulesSchema,
  salesSettingsSchema,
} from "./response";
import {
  createSalesRule,
  deleteSalesRule,
  listSalesRules,
  updateSalesRule,
} from "./rule-admin";
import {
  createOpportunityBody,
  createReasonBody,
  createRuleBody,
  fromRequestBody,
  opportunityOutcomeBody,
  opportunityParam,
  pipelineQuery,
  reasonParam,
  ruleParam,
  updateOpportunityBody,
  updateReasonBody,
  updateRuleBody,
  updateSettingsBody,
  workspaceParam,
} from "./schema";
import { salesSettings, updateSalesSettings } from "./settings";

// What the whole Sales app shares, mounted at /sales: its settings, reasons
// and rules, and the pipeline. Quotes, orders and invoices have their own
// folders under the same path.

type Variables = BaseVariables & { workspaceId: string };

const TAGS = ["Sales"];
const access = (permission: Record<string, string[]>) => [
  workspaceAccess.fromParam(),
  requireWorkspacePermission(permission),
  requireSalesApp(),
];
const json = <Schema>(schema: Schema) => ({
  required: true,
  content: { "application/json": { schema } },
});
const denied = (permission: string) =>
  errorResponse(
    `Missing ${permission}, or the Sales app is off in this workspace`,
  );
const invalid = errorResponse("An invalid field");
const READ = { sales_quote: ["read"] };
const MANAGE = { workspace: ["manage_settings"] };

const getSettingsRoute = createRoute({
  method: "get",
  operationId: "getSalesSettings",
  path: "/{workspaceId}/settings",
  tags: TAGS,
  summary: "Get the Sales settings",
  description:
    "Validity, terms, invoicing limits and the projects Sales uses; the defaults until someone saves any. Needs sales_quote:read.",
  middleware: access(READ),
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The settings", salesSettingsSchema),
    403: denied("sales_quote:read"),
  },
});

const updateSettingsRoute = createRoute({
  method: "patch",
  operationId: "updateSalesSettings",
  path: "/{workspaceId}/settings",
  tags: TAGS,
  summary: "Change the Sales settings",
  description:
    "Saves the fields given. Documents already sent keep their terms. Needs workspace:manage_settings.",
  middleware: access(MANAGE),
  request: { params: workspaceParam, body: json(updateSettingsBody) },
  responses: {
    200: jsonResponse("The settings", salesSettingsSchema),
    400: invalid,
    403: denied("workspace:manage_settings"),
    404: errorResponse("Project not found"),
  },
});

const listReasonsRoute = createRoute({
  method: "get",
  operationId: "listSalesReasons",
  path: "/{workspaceId}/reasons",
  tags: TAGS,
  summary: "List the reasons for lost and unquoted work",
  description:
    "Both lists, the ones turned off included. Needs sales_quote:read.",
  middleware: access(READ),
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The reasons", salesReasonsSchema),
    403: denied("sales_quote:read"),
  },
});
const reasonTaken = errorResponse(
  "The name is taken, the reason is in use, or there are too many",
);

const createReasonRoute = createRoute({
  method: "post",
  operationId: "createSalesReason",
  path: "/{workspaceId}/reasons",
  tags: TAGS,
  summary: "Add a reason",
  description: "Answers with every reason. Needs workspace:manage_settings.",
  middleware: access(MANAGE),
  request: { params: workspaceParam, body: json(createReasonBody) },
  responses: {
    200: jsonResponse("The reasons", salesReasonsSchema),
    400: invalid,
    403: denied("workspace:manage_settings"),
    409: reasonTaken,
  },
});

const updateReasonRoute = createRoute({
  method: "patch",
  operationId: "updateSalesReason",
  path: "/{workspaceId}/reasons/{reasonId}",
  tags: TAGS,
  summary: "Rename a reason, move it or turn it off",
  description: "Needs workspace:manage_settings.",
  middleware: access(MANAGE),
  request: { params: reasonParam, body: json(updateReasonBody) },
  responses: {
    200: jsonResponse("The reasons", salesReasonsSchema),
    400: invalid,
    403: denied("workspace:manage_settings"),
    404: errorResponse("Reason not found"),
    409: reasonTaken,
  },
});

const deleteReasonRoute = createRoute({
  method: "delete",
  operationId: "deleteSalesReason",
  path: "/{workspaceId}/reasons/{reasonId}",
  tags: TAGS,
  summary: "Delete a reason nothing uses",
  description: "Needs workspace:manage_settings.",
  middleware: access(MANAGE),
  request: { params: reasonParam },
  responses: {
    200: jsonResponse("The reasons", salesReasonsSchema),
    403: denied("workspace:manage_settings"),
    404: errorResponse("Reason not found"),
    409: reasonTaken,
  },
});

const listRulesRoute = createRoute({
  method: "get",
  operationId: "listSalesRules",
  path: "/{workspaceId}/rules",
  tags: TAGS,
  summary: "List the sales rules",
  description:
    "What may be sold to whom, in which quantities and at which discount. Lowest prices are null without sales_price:read. Needs sales_quote:read.",
  middleware: access(READ),
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The rules", salesRulesSchema),
    403: denied("sales_quote:read"),
  },
});

const ruleGone = errorResponse("Rule, item, category or customer not found");

const createRuleRoute = createRoute({
  method: "post",
  operationId: "createSalesRule",
  path: "/{workspaceId}/rules",
  tags: TAGS,
  summary: "Add a sales rule",
  description:
    "Checked on the lines of quotes and orders from now on. Answers with every rule. Needs workspace:manage_settings, and sales_price:read for a lowest price.",
  middleware: access(MANAGE),
  request: { params: workspaceParam, body: json(createRuleBody) },
  responses: {
    200: jsonResponse("The rules", salesRulesSchema),
    400: invalid,
    403: denied("workspace:manage_settings"),
    404: ruleGone,
    409: errorResponse("Too many rules"),
  },
});

const updateRuleRoute = createRoute({
  method: "patch",
  operationId: "updateSalesRule",
  path: "/{workspaceId}/rules/{ruleId}",
  tags: TAGS,
  summary: "Change a sales rule",
  description:
    "Needs workspace:manage_settings, and sales_price:read for a lowest price.",
  middleware: access(MANAGE),
  request: { params: ruleParam, body: json(updateRuleBody) },
  responses: {
    200: jsonResponse("The rules", salesRulesSchema),
    400: invalid,
    403: denied("workspace:manage_settings"),
    404: ruleGone,
  },
});

const deleteRuleRoute = createRoute({
  method: "delete",
  operationId: "deleteSalesRule",
  path: "/{workspaceId}/rules/{ruleId}",
  tags: TAGS,
  summary: "Delete a sales rule",
  description: "Needs workspace:manage_settings.",
  middleware: access(MANAGE),
  request: { params: ruleParam },
  responses: {
    200: jsonResponse("The rules", salesRulesSchema),
    403: denied("workspace:manage_settings"),
    404: ruleGone,
  },
});

const pipelineRoute = createRoute({
  method: "get",
  operationId: "getSalesPipeline",
  path: "/{workspaceId}/pipeline",
  tags: TAGS,
  summary: "Get the pipeline",
  description:
    "The stages of the pipeline project and its opportunities: each is a task, its column the stage. Move one with the task API. Values are null without sales_price:read. Needs sales_quote:read.",
  middleware: access(READ),
  request: { params: workspaceParam, query: pipelineQuery },
  responses: {
    200: jsonResponse("The pipeline", pipelineSchema),
    400: errorResponse("An invalid filter"),
    403: denied("sales_quote:read"),
  },
});

const setupPipelineRoute = createRoute({
  method: "post",
  operationId: "setUpSalesPipeline",
  path: "/{workspaceId}/pipeline/setup",
  tags: TAGS,
  summary: "Create the pipeline project",
  description:
    "Creates a project from the Sales pipeline template, with its Intake on, and makes it the pipeline. Answers the current one when it is set already. Needs workspace:manage_settings and project:create.",
  middleware: access({ ...MANAGE, project: ["create"] }),
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The project", pipelineProjectSchema),
    403: denied("workspace:manage_settings or project:create"),
    409: errorResponse("No free project key"),
  },
});

const pipelineRequestsRoute = createRoute({
  method: "get",
  operationId: "listSalesPipelineRequests",
  path: "/{workspaceId}/pipeline/requests",
  tags: TAGS,
  summary: "List requests that can become opportunities",
  description:
    "Requests waiting in the Intake of the pipeline project, from its form, its address or the app, with the customer the sender's address belongs to. Needs sales_quote:read and intake:triage.",
  middleware: access({ ...READ, intake: ["triage"] }),
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The requests", pipelineRequestsSchema),
    403: denied("sales_quote:read or intake:triage"),
  },
});

const fromRequestRoute = createRoute({
  method: "post",
  operationId: "createOpportunityFromRequest",
  path: "/{workspaceId}/pipeline/from-request",
  tags: TAGS,
  summary: "Turn a request into an opportunity",
  description:
    "Accepts the request into the first stage, links the customer (or adds the sender as a new one) and, when asked, starts a draft quote: all of it or nothing. Needs sales_quote:create and intake:triage, and customer:create for a new customer.",
  middleware: access({ sales_quote: ["create"], intake: ["triage"] }),
  request: { params: workspaceParam, body: json(fromRequestBody) },
  responses: {
    200: jsonResponse("What was made", fromRequestSchema),
    400: invalid,
    403: denied("sales_quote:create, intake:triage or customer:create"),
    404: errorResponse("Request or customer not found"),
    ...preflightResponses,
    409: errorResponse(
      `Warnings to acknowledge; the request was handled already; or: ${NO_PIPELINE}`,
    ),
  },
});

const createOpportunityRoute = createRoute({
  method: "post",
  operationId: "createSalesOpportunity",
  path: "/{workspaceId}/pipeline",
  tags: TAGS,
  summary: "Add an opportunity",
  description:
    "Creates a task in the pipeline project with the customer, the value and the expected close. Needs sales_quote:create and task:create there, and sales_price:read to set a value.",
  middleware: access({ sales_quote: ["create"] }),
  request: { params: workspaceParam, body: json(createOpportunityBody) },
  responses: {
    200: jsonResponse("The opportunity", opportunitySchema),
    400: invalid,
    403: denied("sales_quote:create, task:create or sales_price:read"),
    404: errorResponse("Customer not found"),
    409: errorResponse(NO_PIPELINE),
    422: preflightResponses[422],
  },
});

const getOpportunityRoute = createRoute({
  method: "get",
  operationId: "getSalesOpportunity",
  path: "/{workspaceId}/pipeline/{taskId}",
  tags: TAGS,
  summary: "Get an opportunity",
  description:
    "By the id of its task, with its quotes. Needs sales_quote:read.",
  middleware: access(READ),
  request: { params: opportunityParam },
  responses: {
    200: jsonResponse("The opportunity", opportunitySchema),
    403: denied("sales_quote:read"),
    404: errorResponse(OPPORTUNITY_NOT_FOUND),
  },
});

const updateOpportunityRoute = createRoute({
  method: "patch",
  operationId: "updateSalesOpportunity",
  path: "/{workspaceId}/pipeline/{taskId}",
  tags: TAGS,
  summary: "Change an opportunity",
  description:
    "The customer, contact, value, currency and expected close. Title, owner and stage belong to the task. Needs sales_quote:update and task:update, and sales_price:read to set a value.",
  middleware: access({ sales_quote: ["update"] }),
  request: { params: opportunityParam, body: json(updateOpportunityBody) },
  responses: {
    200: jsonResponse("The opportunity", opportunitySchema),
    400: invalid,
    403: denied("sales_quote:update, task:update or sales_price:read"),
    404: errorResponse(OPPORTUNITY_NOT_FOUND),
    422: preflightResponses[422],
  },
});

const outcomeRoute = createRoute({
  method: "post",
  operationId: "setSalesOpportunityOutcome",
  path: "/{workspaceId}/pipeline/{taskId}/outcome",
  tags: TAGS,
  summary: "Win, lose or reopen an opportunity",
  description:
    "Its task moves to the first done, cancelled or open column. A lost one can keep a reason and a note; on one that is lost already they are changed. Needs sales_quote:update and task:update.",
  middleware: access({ sales_quote: ["update"] }),
  request: { params: opportunityParam, body: json(opportunityOutcomeBody) },
  responses: {
    200: jsonResponse("The opportunity", opportunitySchema),
    400: invalid,
    403: denied("sales_quote:update or task:update"),
    404: errorResponse(OPPORTUNITY_NOT_FOUND),
    409: errorResponse("The task is locked, or the column needs an approval"),
  },
});

const by = (c: Context<{ Variables: Variables }>) => ({
  workspaceId: c.get("workspaceId"),
  userId: c.get("userId"),
});

async function dealReader(c: Context<{ Variables: Variables }>) {
  return {
    ...by(c),
    hiddenProjectIds: await requestHiddenProjectIds(c),
    seesPrices: await maySeeSalesPrices(c),
  };
}

/** A sales price someone types is one they may see. */
async function assertMayPrice(c: Context, names: boolean) {
  if (names && !(await maySeeSalesPrices(c))) {
    throw new HTTPException(403, {
      message: "Setting a sales price needs the right to see sales prices",
    });
  }
}

const settingsOf = async (workspaceId: string) => {
  const { workspaceId: _, ...settings } = await salesSettings(db, workspaceId);
  return settings;
};

const router = apiRouter<Variables>()
  .openapi(getSettingsRoute, async (c) =>
    c.json(await settingsOf(c.get("workspaceId")), 200),
  )
  .openapi(updateSettingsRoute, async (c) => {
    await updateSalesSettings({ ...by(c), patch: c.req.valid("json") });
    return c.json(await settingsOf(c.get("workspaceId")), 200);
  })
  .openapi(listReasonsRoute, async (c) =>
    c.json(await listSalesReasons(c.get("workspaceId")), 200),
  )
  .openapi(createReasonRoute, async (c) =>
    c.json(await createSalesReason(by(c), c.req.valid("json")), 200),
  )
  .openapi(updateReasonRoute, async (c) =>
    c.json(
      await updateSalesReason(
        by(c),
        c.req.valid("param").reasonId,
        c.req.valid("json"),
      ),
      200,
    ),
  )
  .openapi(deleteReasonRoute, async (c) =>
    c.json(await deleteSalesReason(by(c), c.req.valid("param").reasonId), 200),
  )
  .openapi(listRulesRoute, async (c) =>
    c.json(
      await listSalesRules(c.get("workspaceId"), await maySeeSalesPrices(c)),
      200,
    ),
  )
  .openapi(createRuleRoute, async (c) => {
    const body = c.req.valid("json");
    await assertMayPrice(c, body.condition === "min_unit_price");
    await createSalesRule(by(c), body);
    return c.json(
      await listSalesRules(c.get("workspaceId"), await maySeeSalesPrices(c)),
      200,
    );
  })
  .openapi(updateRuleRoute, async (c) => {
    const body = c.req.valid("json");
    await assertMayPrice(c, body.condition === "min_unit_price");
    await updateSalesRule(by(c), c.req.valid("param").ruleId, body, () =>
      assertMayPrice(c, true),
    );
    return c.json(
      await listSalesRules(c.get("workspaceId"), await maySeeSalesPrices(c)),
      200,
    );
  })
  .openapi(deleteRuleRoute, async (c) => {
    await deleteSalesRule(by(c), c.req.valid("param").ruleId);
    return c.json(
      await listSalesRules(c.get("workspaceId"), await maySeeSalesPrices(c)),
      200,
    );
  })
  .openapi(pipelineRoute, async (c) =>
    c.json(await pipelineBoard(await dealReader(c), c.req.valid("query")), 200),
  )
  .openapi(setupPipelineRoute, async (c) =>
    c.json(await createPipelineProject(c, by(c)), 200),
  )
  .openapi(pipelineRequestsRoute, async (c) =>
    c.json(await pipelineRequests(await dealReader(c)), 200),
  )
  .openapi(fromRequestRoute, async (c) => {
    const body = c.req.valid("json");
    if (
      body.newCustomer &&
      !(await hasWorkspacePermission(c, { customer: ["create"] }))
    ) {
      throw new HTTPException(403, {
        message: "Adding a customer needs the right to create customers",
      });
    }
    return c.json(
      await opportunityFromRequest(
        c,
        {
          ...by(c),
          hidden: await requestHiddenProjectIds(c),
          mayAddContact: await hasWorkspacePermission(c, {
            customer: ["update"],
          }),
        },
        body,
      ),
      200,
    );
  })
  .openapi(createOpportunityRoute, async (c) => {
    const body = c.req.valid("json");
    await assertMayPrice(c, Boolean(body.value));
    const reader = await dealReader(c);
    const taskId = await createOpportunity(
      c,
      { ...by(c), hidden: reader.hiddenProjectIds },
      body,
    );
    return c.json(await opportunityDetail(reader, taskId), 200);
  })
  .openapi(getOpportunityRoute, async (c) =>
    c.json(
      await opportunityDetail(await dealReader(c), c.req.valid("param").taskId),
      200,
    ),
  )
  .openapi(updateOpportunityRoute, async (c) => {
    const body = c.req.valid("json");
    const { taskId } = c.req.valid("param");
    await assertMayPrice(c, body.value !== undefined);
    const reader = await dealReader(c);
    await saveOpportunity(c, reader, taskId, body);
    return c.json(await opportunityDetail(reader, taskId), 200);
  })
  .openapi(outcomeRoute, async (c) => {
    const { taskId } = c.req.valid("param");
    const reader = await dealReader(c);
    await decideOpportunity(c, reader, taskId, c.req.valid("json"));
    return c.json(await opportunityDetail(reader, taskId), 200);
  });

export default router;

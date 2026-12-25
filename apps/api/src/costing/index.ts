import { HTTPException } from "hono/http-exception";
import { idempotent } from "../idempotency/middleware";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
  lookupNotFound,
} from "../openapi";
import { requestHiddenProjectIds } from "../project/visibility";
import { preflightResponses, preflightResultSchema } from "../utils/posting";
import { isUserSession } from "../utils/require-user-session";
import {
  hasWorkspacePermission,
  projectsCappedAgainst,
  requireWorkspacePermission,
  workspacePermissionChecker,
} from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { requireWorkspaceApp } from "../workspace-app/gate";
import {
  costingProjectAccess,
  costingTaskAccess,
  expenseAccess,
} from "./access";
import billingRoutes from "./billing-routes";
import {
  addExchangeRate,
  deleteExchangeRate,
  listExchangeRates,
} from "./exchange";
import {
  approveExpense,
  createExpense,
  listExpenses,
  rejectExpense,
  voidExpense,
  withdrawExpense,
} from "./expenses";
import { listExports, runCostExport } from "./export";
import { assertLockMoveAcknowledged, lockPreview } from "./lock";
import { priceProjectTime } from "./price-time";
import { createRate, deleteRate, listRates, updateRate } from "./rates";
import {
  costEntryPageSchema,
  costExportListSchema,
  costingProjectListSchema,
  costingSettingsSchema,
  costRateListSchema,
  costRateSchema,
  deletedExchangeRateSchema,
  deletedRateSchema,
  exchangeRateListSchema,
  expenseListSchema,
  expenseSchema,
  lockPreviewSchema,
  projectCostSummarySchema,
  taskCostSummarySchema,
} from "./response";
import {
  costEntriesQuery,
  costingSettingsBody,
  createExchangeRateBody,
  createExpenseBody,
  createExportBody,
  createRateBody,
  decideExpenseBody,
  exchangeRateParam,
  expenseParam,
  listExpensesQuery,
  listRatesQuery,
  lockPreviewQuery,
  projectBudgetBody,
  projectIdParam,
  rateParam,
  taskIdParam,
  updateRateBody,
  workspaceIdParam,
} from "./schema";
import { getSettingsView, saveCostingSettings } from "./settings";
import {
  listCostEntries,
  projectCostSummary,
  setProjectBudgets,
  taskCostSummary,
  workspaceProjectCosts,
} from "./summary";
import "./expense-records";
import "./subscribers";

// The Costing app (tag "Costing"): rates, the project cost ledger, budget
// against actual, expenses, the lock date and the cost export. Every route
// runs the app gate after its permission check. Money is answered only to
// callers with cost:read (rates: cost_rate:read); a claimant without them
// sees only the amounts they typed on their own expenses.

const TAGS = ["Costing"];
const costing = requireWorkspaceApp("costing");
const APP_OFF = "while the Costing app is off (code APP_DISABLED)";

type Variables = BaseVariables & {
  workspaceId: string;
  projectId?: string;
  expenseSubmittedBy?: string | null;
};

const json = <T>(schema: T) => ({
  required: true,
  content: { "application/json": { schema } },
});

// --- Settings and lock date -------------------------------------------------

const getSettingsRoute = createRoute({
  method: "get",
  operationId: "getCostingSettings",
  path: "/workspace/{workspaceId}/settings",
  tags: TAGS,
  summary: "Get costing settings",
  description:
    "The workspace currency, lock date, billable default and the account codes of the cost export. Holds no amounts, so every member may read it.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ workspace: ["read"] }),
    costing,
  ] as const,
  request: { params: workspaceIdParam },
  responses: {
    200: jsonResponse("The settings", costingSettingsSchema),
    403: errorResponse(`No workspace access, or ${APP_OFF}`),
  },
});

const updateSettingsRoute = createRoute({
  method: "put",
  operationId: "updateCostingSettings",
  path: "/workspace/{workspaceId}/settings",
  tags: TAGS,
  summary: "Update costing settings",
  description:
    "Change the currency (only before the first cost), the billable default, the account codes of the cost export or the lock date. Moving the lock date forward answers 409 with its warnings until every warning code is in acknowledgedWarnings. Needs workspace:manage_settings.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ workspace: ["manage_settings"] }),
    costing,
  ] as const,
  request: { params: workspaceIdParam, body: json(costingSettingsBody) },
  responses: {
    200: jsonResponse("The saved settings", costingSettingsSchema),
    400: errorResponse("Invalid body, unknown currency or a future lock date"),
    403: errorResponse(
      `No workspace access, missing workspace:manage_settings, or ${APP_OFF}`,
    ),
    409: jsonResponse(
      "The lock move has warnings to acknowledge (resend with every code in acknowledgedWarnings), or the currency is locked (text)",
      preflightResultSchema,
    ),
  },
});

const lockPreviewRoute = createRoute({
  method: "get",
  operationId: "previewCostingLock",
  path: "/workspace/{workspaceId}/lock-preview",
  tags: TAGS,
  summary: "Preview a lock date",
  description:
    "What moving the lock date to `date` would freeze, and the warnings to acknowledge first (running timers, expenses awaiting a decision). Counts only. Needs workspace:manage_settings.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ workspace: ["manage_settings"] }),
    costing,
  ] as const,
  request: { params: workspaceIdParam, query: lockPreviewQuery },
  responses: {
    200: jsonResponse("The preview", lockPreviewSchema),
    403: errorResponse(
      `No workspace access, missing workspace:manage_settings, or ${APP_OFF}`,
    ),
  },
});

// --- Exchange rates ---------------------------------------------------------

const listExchangeRatesRoute = createRoute({
  method: "get",
  operationId: "listExchangeRates",
  path: "/workspace/{workspaceId}/exchange-rates",
  tags: TAGS,
  summary: "List exchange rates",
  description:
    "What one unit of each currency is worth in the company currency, from a day on. Used where Costing rates price a work order kept in another currency; each cost keeps the rate it used. Needs cost:read.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ cost: ["read"] }),
    costing,
  ] as const,
  request: { params: workspaceIdParam },
  responses: {
    200: jsonResponse(
      "The rates, newest first per currency",
      exchangeRateListSchema,
    ),
    403: errorResponse(`No workspace access, missing cost:read, or ${APP_OFF}`),
  },
});

const createExchangeRateRoute = createRoute({
  method: "post",
  operationId: "createExchangeRate",
  path: "/workspace/{workspaceId}/exchange-rates",
  tags: TAGS,
  summary: "Add an exchange rate",
  description:
    "Adds what one unit of a currency is worth in the company currency from a day on. Costs already written keep the rate they used. Needs cost_rate:manage.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ cost_rate: ["manage"] }),
    costing,
  ] as const,
  request: { params: workspaceIdParam, body: json(createExchangeRateBody) },
  responses: {
    200: jsonResponse("The rates", exchangeRateListSchema),
    400: errorResponse("Invalid body"),
    403: errorResponse(
      `No workspace access, missing cost_rate:manage, or ${APP_OFF}`,
    ),
    409: errorResponse("The currency has a rate from that day already"),
    422: errorResponse(
      "Not a currency, a rate above 0 or a date, or the company currency itself",
    ),
  },
});

const deleteExchangeRateRoute = createRoute({
  method: "delete",
  operationId: "deleteExchangeRate",
  path: "/workspace/{workspaceId}/exchange-rates/{exchangeRateId}",
  tags: TAGS,
  summary: "Remove an exchange rate",
  description:
    "Removes a rate. Costs priced with it keep it. Needs cost_rate:manage.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ cost_rate: ["manage"] }),
    costing,
  ] as const,
  request: { params: exchangeRateParam },
  responses: {
    200: jsonResponse("The removed rate", deletedExchangeRateSchema),
    403: errorResponse(
      `No workspace access, missing cost_rate:manage, or ${APP_OFF}`,
    ),
    404: errorResponse("No such rate in this workspace"),
  },
});

// --- Rates ------------------------------------------------------------------

const listRatesRoute = createRoute({
  method: "get",
  operationId: "listCostRates",
  path: "/workspace/{workspaceId}/rates",
  tags: TAGS,
  summary: "List cost and bill rates",
  description:
    "Every rate of the workspace with its subject and effective dates. Rates reveal pay, so this needs cost_rate:read (owners and admins by default).",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ cost_rate: ["read"] }),
    costing,
  ] as const,
  request: { params: workspaceIdParam, query: listRatesQuery },
  responses: {
    200: jsonResponse("The rates", costRateListSchema),
    403: errorResponse(
      `No workspace access, missing cost_rate:read, or ${APP_OFF}`,
    ),
  },
});

const createRateRoute = createRoute({
  method: "post",
  operationId: "createCostRate",
  path: "/workspace/{workspaceId}/rates",
  tags: TAGS,
  summary: "Add a rate",
  description:
    "Add an hourly rate for a member, a role, a work center or the workspace default, from a day on. Time is priced at the rate in force on its own day: the member's rate, then their role's, then the default. A rate for the same subject and kind may not overlap another. Needs cost_rate:manage.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ cost_rate: ["manage"] }),
    costing,
  ] as const,
  request: { params: workspaceIdParam, body: json(createRateBody) },
  responses: {
    200: jsonResponse("The new rate", costRateSchema),
    400: errorResponse(
      "Invalid body, an unknown subject or a kind the subject can't take",
    ),
    403: errorResponse(
      `No workspace access, missing cost_rate:manage, or ${APP_OFF}`,
    ),
    409: errorResponse("Another rate for the subject overlaps these dates"),
  },
});

const updateRateRoute = createRoute({
  method: "patch",
  operationId: "updateCostRate",
  path: "/workspace/{workspaceId}/rates/{rateId}",
  tags: TAGS,
  summary: "Change or end a rate",
  description:
    "A rate that never priced anything can change freely. A used rate keeps its amount and start; only its end date (not before the last day it priced) and note change: end it and add a new rate instead. Needs cost_rate:manage.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ cost_rate: ["manage"] }),
    costing,
  ] as const,
  request: { params: rateParam, body: json(updateRateBody) },
  responses: {
    200: jsonResponse("The changed rate", costRateSchema),
    400: errorResponse("Invalid body or an end before the start"),
    403: errorResponse(
      `No workspace access, missing cost_rate:manage, or ${APP_OFF}`,
    ),
    404: errorResponse("No such rate in this workspace"),
    409: errorResponse(
      "A used rate's amount or start, an end before its last use, or an overlap",
    ),
  },
});

const deleteRateRoute = createRoute({
  method: "delete",
  operationId: "deleteCostRate",
  path: "/workspace/{workspaceId}/rates/{rateId}",
  tags: TAGS,
  summary: "Remove a rate",
  description:
    "Remove a rate that never priced anything. A used rate is kept for the record; set its end date instead. Needs cost_rate:manage.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ cost_rate: ["manage"] }),
    costing,
  ] as const,
  request: { params: rateParam },
  responses: {
    200: jsonResponse("The removed rate", deletedRateSchema),
    403: errorResponse(
      `No workspace access, missing cost_rate:manage, or ${APP_OFF}`,
    ),
    404: errorResponse("No such rate in this workspace"),
    409: errorResponse("The rate already priced work"),
  },
});

// --- Projects, tasks and the ledger -----------------------------------------

const listProjectsRoute = createRoute({
  method: "get",
  operationId: "listCostingProjects",
  path: "/workspace/{workspaceId}/projects",
  tags: TAGS,
  summary: "List projects with budget and actual cost",
  description:
    "Every live project the caller can see, with its total budget, actual cost and billable value. Projects whose project role withholds cost:read are left out. Needs cost:read.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ cost: ["read"] }),
    costing,
  ] as const,
  request: { params: workspaceIdParam },
  responses: {
    200: jsonResponse("The projects", costingProjectListSchema),
    403: errorResponse(`No workspace access, missing cost:read, or ${APP_OFF}`),
  },
});

const projectSummaryRoute = createRoute({
  method: "get",
  operationId: "getProjectCosts",
  path: "/project/{projectId}/summary",
  tags: TAGS,
  summary: "Get a project's budget and actual cost",
  description:
    "Budgets against the ledger: totals by kind, person, month and task, billable value, and finished time no cost row carries. Per-person and per-task time is null without cost_rate:read, since with the amount it gives away a rate. Needs cost:read.",
  middleware: [
    costingProjectAccess(),
    requireWorkspacePermission({ cost: ["read"] }),
    costing,
  ] as const,
  request: { params: projectIdParam },
  responses: {
    200: jsonResponse("The summary", projectCostSummarySchema),
    403: errorResponse(`No workspace access, missing cost:read, or ${APP_OFF}`),
    404: lookupNotFound("project"),
  },
});

const setBudgetRoute = createRoute({
  method: "put",
  operationId: "setProjectBudget",
  path: "/project/{projectId}/budget",
  tags: TAGS,
  summary: "Set a project's budgets",
  description:
    "Set or clear the total, labour, expense and material budgets and the planned hours. Needs cost:read and budget:update.",
  middleware: [
    costingProjectAccess(),
    requireWorkspacePermission({ cost: ["read"], budget: ["update"] }),
    costing,
  ] as const,
  request: { params: projectIdParam, body: json(projectBudgetBody) },
  responses: {
    200: jsonResponse(
      "The project's summary with the new budgets",
      projectCostSummarySchema,
    ),
    400: errorResponse(
      "Invalid body, a kind listed twice, or hours on a kind budget",
    ),
    403: errorResponse(
      `No workspace access, missing cost:read or budget:update, or ${APP_OFF}`,
    ),
    404: lookupNotFound("project"),
  },
});

const priceTimeRoute = createRoute({
  method: "post",
  operationId: "priceProjectTime",
  path: "/project/{projectId}/price-time",
  tags: TAGS,
  summary: "Cost a project's time that has no cost yet",
  description:
    "Prices finished time that no cost row carries (logged while the app was off, or before a rate covered its day) at the rate of each entry's own day. Time with still no rate, or on a locked day, stays as it is; see unpricedSeconds in the answer. Costs already recorded never change. Needs cost:read and cost_rate:manage.",
  middleware: [
    costingProjectAccess(),
    requireWorkspacePermission({ cost: ["read"], cost_rate: ["manage"] }),
    costing,
  ] as const,
  request: { params: projectIdParam },
  responses: {
    200: jsonResponse("The project's new summary", projectCostSummarySchema),
    403: errorResponse(
      `No workspace access, missing cost:read or cost_rate:manage, or ${APP_OFF}`,
    ),
    404: lookupNotFound("project"),
  },
});

const listEntriesRoute = createRoute({
  method: "get",
  operationId: "listProjectCostEntries",
  path: "/project/{projectId}/entries",
  tags: TAGS,
  summary: "List a project's cost rows",
  description:
    "The project's cost ledger, newest day first. Rows are never edited: a correction shows as a reversal row (reversesId) plus a new row. A row's time is null without cost_rate:read. Needs cost:read.",
  middleware: [
    costingProjectAccess(),
    requireWorkspacePermission({ cost: ["read"] }),
    costing,
  ] as const,
  request: { params: projectIdParam, query: costEntriesQuery },
  responses: {
    200: jsonResponse("One page of rows", costEntryPageSchema),
    403: errorResponse(`No workspace access, missing cost:read, or ${APP_OFF}`),
    404: lookupNotFound("project"),
  },
});

const taskSummaryRoute = createRoute({
  method: "get",
  operationId: "getTaskCosts",
  path: "/task/{taskId}/summary",
  tags: TAGS,
  summary: "Get a task's cost",
  description:
    "The task's actual cost with its subtasks, by kind, for the task's cost card. Needs cost:read.",
  middleware: [
    costingTaskAccess(),
    requireWorkspacePermission({ cost: ["read"] }),
    costing,
  ] as const,
  request: { params: taskIdParam },
  responses: {
    200: jsonResponse("The task's cost", taskCostSummarySchema),
    403: errorResponse(`No workspace access, missing cost:read, or ${APP_OFF}`),
    404: lookupNotFound("task"),
  },
});

// --- Expenses ---------------------------------------------------------------

const createExpenseRoute = createRoute({
  method: "post",
  operationId: "createExpense",
  path: "/project/{projectId}/expenses",
  tags: TAGS,
  summary: "Submit an expense",
  description:
    "Claim an expense or a material cost on a project (optionally one of its tasks). It waits for approval before it counts as cost. Refused on or before the lock date. Honours Idempotency-Key. Needs expense:create.",
  middleware: [
    costingProjectAccess(),
    requireWorkspacePermission({ expense: ["create"] }),
    costing,
    idempotent(),
  ] as const,
  request: { params: projectIdParam, body: json(createExpenseBody) },
  responses: {
    200: jsonResponse("The submitted expense", expenseSchema),
    400: errorResponse("Invalid body, or a task of another project"),
    403: errorResponse(
      `No workspace access, missing expense:create, or ${APP_OFF}`,
    ),
    404: lookupNotFound("project"),
    // Budget control (warn to acknowledge, or block).
    409: preflightResponses[409],
    422: errorResponse(
      "The day is on or before the lock date, or the project's budget blocks it (JSON, PreflightResult)",
    ),
  },
});

const listExpensesRoute = createRoute({
  method: "get",
  operationId: "listExpenses",
  path: "/workspace/{workspaceId}/expenses",
  tags: TAGS,
  summary: "List expenses",
  description:
    "Expense claims, newest first (at most 500). With expense:read, everyone's in the projects the caller can see; with only expense:create, the caller's own.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ workspace: ["read"] }),
    costing,
  ] as const,
  request: { params: workspaceIdParam, query: listExpensesQuery },
  responses: {
    200: jsonResponse("The expenses", expenseListSchema),
    403: errorResponse(
      `No workspace access, neither expense:read nor expense:create, or ${APP_OFF}`,
    ),
  },
});

// Generic over the action so each route keeps its literal path, which the
// typed client needs.
function decideRoute<Action extends "approve" | "reject" | "void" | "withdraw">(
  action: Action,
  operationId: string,
  summary: string,
  description: string,
) {
  const permission =
    action === "withdraw" ? { expense: ["create"] } : { expense: ["approve"] };
  return createRoute({
    method: "post",
    operationId,
    path: `/expense/{id}/${action}` as `/expense/{id}/${Action}`,
    tags: TAGS,
    summary,
    description,
    middleware: [
      expenseAccess(),
      requireWorkspacePermission(permission),
      costing,
    ] as const,
    request: {
      params: expenseParam,
      body: { ...json(decideExpenseBody), required: false },
    },
    responses: {
      200: jsonResponse("The expense", expenseSchema),
      403: errorResponse(
        `Missing ${action === "withdraw" ? "expense:create, or not your expense" : "expense:approve"}, or ${APP_OFF}`,
      ),
      404: errorResponse("No such expense, or one the caller can't reach"),
      409: errorResponse(
        "The expense is not in a state that allows this; on approve, also budget warnings to acknowledge (JSON, PreflightResult)",
      ),
      422: errorResponse(
        "The expense's day is on or before the lock date; on approve, also blocked by the project's budget",
      ),
    },
  });
}

const approveExpenseRoute = decideRoute(
  "approve",
  "approveExpense",
  "Approve an expense",
  "Approve a submitted expense: it is posted to the project's cost ledger on its own day. A repeat answers 409 and posts nothing. The person who submitted it can approve it only while nobody else in the workspace has expense:approve, and only signed in, not with an API key or a connection (403 otherwise); the claim's history and the audit log then say they approved it alone. Needs expense:approve.",
);
const rejectExpenseRoute = decideRoute(
  "reject",
  "rejectExpense",
  "Reject an expense",
  "Reject a submitted expense, with an optional note. Nothing is posted. Needs expense:approve.",
);
const voidExpenseRoute = decideRoute(
  "void",
  "voidExpense",
  "Void an approved expense",
  "Take back an approved expense: its cost row is reversed on its own day (a reversal row; nothing is deleted). The person who submitted it can void it only while nobody else in the workspace has expense:approve, and only signed in, not with an API key or a connection (403 otherwise); the claim's history and the audit log then say they voided it alone. Needs expense:approve.",
);
const withdrawExpenseRoute = decideRoute(
  "withdraw",
  "withdrawExpense",
  "Withdraw your expense",
  "The submitter takes back an expense nobody has decided yet. Needs expense:create.",
);

// --- Exports ----------------------------------------------------------------

const listExportsRoute = createRoute({
  method: "get",
  operationId: "listCostExports",
  path: "/workspace/{workspaceId}/exports",
  tags: TAGS,
  summary: "List cost exports",
  description: "The last 100 export runs. Needs cost:read.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ cost: ["read"] }),
    costing,
  ] as const,
  request: { params: workspaceIdParam },
  responses: {
    200: jsonResponse("The runs", costExportListSchema),
    403: errorResponse(`No workspace access, missing cost:read, or ${APP_OFF}`),
  },
});

const createExportRoute = createRoute({
  method: "post",
  operationId: "createCostExport",
  path: "/workspace/{workspaceId}/exports",
  tags: TAGS,
  summary: "Export costs as CSV",
  description:
    "A CSV (UTF-8 with a byte-order mark) of the cost rows dated in the range, in the projects the caller can see: detail lines, or a journal summary per day and kind. Labour is costing rate x hours, not wages paid. The file is written only when its detail and summary totals tie out. Rates, and the detail file's per-row hours, appear only for callers with cost_rate:read; a task since moved to a project the caller can't see has no key or title. advanceLock also moves the lock date to `to` (needs workspace:manage_settings; warnings as for the settings route). Needs cost:read.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ cost: ["read"] }),
    costing,
  ] as const,
  request: { params: workspaceIdParam, body: json(createExportBody) },
  responses: {
    200: {
      description: "The CSV file",
      content: { "text/csv": { schema: { type: "string" as const } } },
    },
    400: errorResponse(
      "Invalid body, a reversed range, or more than two years",
    ),
    403: errorResponse(
      `No workspace access, missing cost:read (or workspace:manage_settings to move the lock), or ${APP_OFF}`,
    ),
    409: preflightResponses[409],
  },
});

/** What the caller may read beyond totals (see CostView). */
async function costView(c: Parameters<typeof requestHiddenProjectIds>[0]) {
  return {
    hiddenProjectIds: await requestHiddenProjectIds(c),
    withRates: await hasWorkspacePermission(c, { cost_rate: ["read"] }),
    // Budgets are shown with budget:read.
    withBudgets: await hasWorkspacePermission(c, { budget: ["read"] }),
  };
}

/** Projects the caller may not see or whose project role withholds `permissions`. */
async function excludedProjects(
  c: Parameters<typeof requestHiddenProjectIds>[0],
  permissions: Record<string, string[]>,
) {
  const hidden = await requestHiddenProjectIds(c);
  const capped = await projectsCappedAgainst(c, permissions);
  return [...new Set([...hidden, ...capped])];
}

const costingApi = apiRouter<Variables>()
  .openapi(getSettingsRoute, async (c) =>
    c.json(await getSettingsView(c.get("workspaceId")), 200),
  )
  .openapi(updateSettingsRoute, async (c) => {
    const body = c.req.valid("json");
    const workspaceId = c.get("workspaceId");
    if (body.lockDate !== undefined) {
      await assertLockMoveAcknowledged(
        workspaceId,
        body.lockDate,
        body.acknowledgedWarnings,
      );
    }
    return c.json(
      await saveCostingSettings({
        workspaceId,
        userId: c.get("userId"),
        currency: body.currency,
        defaultBillable: body.defaultBillable,
        lockDate: body.lockDate,
        accountCodes: body.accountCodes,
      }),
      200,
    );
  })
  .openapi(lockPreviewRoute, async (c) =>
    c.json(
      await lockPreview(c.get("workspaceId"), c.req.valid("query").date),
      200,
    ),
  )
  .openapi(listRatesRoute, async (c) =>
    c.json(await listRates(c.get("workspaceId"), c.req.valid("query")), 200),
  )
  .openapi(createRateRoute, async (c) =>
    c.json(
      await createRate({
        ...c.req.valid("json"),
        workspaceId: c.get("workspaceId"),
        userId: c.get("userId"),
      }),
      200,
    ),
  )
  .openapi(updateRateRoute, async (c) =>
    c.json(
      await updateRate({
        ...c.req.valid("json"),
        id: c.req.valid("param").rateId,
        workspaceId: c.get("workspaceId"),
        userId: c.get("userId"),
      }),
      200,
    ),
  )
  .openapi(listExchangeRatesRoute, async (c) =>
    c.json(await listExchangeRates(c.get("workspaceId")), 200),
  )
  .openapi(createExchangeRateRoute, async (c) => {
    const workspaceId = c.get("workspaceId");
    await addExchangeRate({
      workspaceId,
      userId: c.get("userId"),
      ...c.req.valid("json"),
    });
    return c.json(await listExchangeRates(workspaceId), 200);
  })
  .openapi(deleteExchangeRateRoute, async (c) =>
    c.json(
      await deleteExchangeRate(
        c.get("workspaceId"),
        c.req.valid("param").exchangeRateId,
      ),
      200,
    ),
  )
  .openapi(deleteRateRoute, async (c) =>
    c.json(
      await deleteRate({
        id: c.req.valid("param").rateId,
        workspaceId: c.get("workspaceId"),
        userId: c.get("userId"),
      }),
      200,
    ),
  )
  .openapi(listProjectsRoute, async (c) =>
    c.json(
      await workspaceProjectCosts(
        c.get("workspaceId"),
        await excludedProjects(c, { cost: ["read"] }),
        await hasWorkspacePermission(c, { budget: ["read"] }),
      ),
      200,
    ),
  )
  .openapi(projectSummaryRoute, async (c) =>
    c.json(
      await projectCostSummary(
        c.req.valid("param").projectId,
        c.get("workspaceId"),
        await costView(c),
      ),
      200,
    ),
  )
  .openapi(setBudgetRoute, async (c) =>
    c.json(
      await setProjectBudgets({
        projectId: c.req.valid("param").projectId,
        workspaceId: c.get("workspaceId"),
        userId: c.get("userId"),
        budgets: c.req.valid("json").budgets,
        view: await costView(c),
      }),
      200,
    ),
  )
  .openapi(priceTimeRoute, async (c) => {
    const { projectId } = c.req.valid("param");
    const workspaceId = c.get("workspaceId");
    await priceProjectTime({ projectId, workspaceId, userId: c.get("userId") });
    return c.json(
      await projectCostSummary(projectId, workspaceId, await costView(c)),
      200,
    );
  })
  .openapi(listEntriesRoute, async (c) =>
    c.json(
      await listCostEntries(
        c.req.valid("param").projectId,
        c.get("workspaceId"),
        c.req.valid("query"),
        await costView(c),
      ),
      200,
    ),
  )
  .openapi(taskSummaryRoute, async (c) =>
    c.json(
      await taskCostSummary(c.req.valid("param").taskId, c.get("workspaceId")),
      200,
    ),
  )
  .openapi(createExpenseRoute, async (c) =>
    c.json(
      await createExpense({
        ...c.req.valid("json"),
        projectId: c.req.valid("param").projectId,
        workspaceId: c.get("workspaceId"),
        userId: c.get("userId"),
        hiddenProjectIds: await requestHiddenProjectIds(c),
      }),
      200,
    ),
  )
  .openapi(listExpensesRoute, async (c) => {
    const can = await workspacePermissionChecker(c);
    const everyone = can({ expense: ["read"] });
    if (!everyone && !can({ expense: ["create"] })) {
      throw new HTTPException(403, { message: "Insufficient permissions" });
    }
    const query = c.req.valid("query");
    return c.json(
      await listExpenses({
        workspaceId: c.get("workspaceId"),
        userId: c.get("userId"),
        everyone,
        excludedProjectIds: await excludedProjects(
          c,
          everyone ? { expense: ["read"] } : { expense: ["create"] },
        ),
        hiddenProjectIds: await requestHiddenProjectIds(c),
        status: query.status,
        projectId: query.projectId,
        mine: query.mine === "true",
      }),
      200,
    );
  })
  .openapi(approveExpenseRoute, async (c) =>
    c.json(
      await approveExpense(
        c.req.valid("param").id,
        c.get("userId"),
        noteOf(c),
        await requestHiddenProjectIds(c),
        acknowledgedOf(c),
        isUserSession(c),
      ),
      200,
    ),
  )
  .openapi(rejectExpenseRoute, async (c) =>
    c.json(
      await rejectExpense(
        c.req.valid("param").id,
        c.get("userId"),
        noteOf(c),
        await requestHiddenProjectIds(c),
      ),
      200,
    ),
  )
  .openapi(voidExpenseRoute, async (c) =>
    c.json(
      await voidExpense(
        c.req.valid("param").id,
        c.get("userId"),
        noteOf(c),
        await requestHiddenProjectIds(c),
        isUserSession(c),
      ),
      200,
    ),
  )
  .openapi(withdrawExpenseRoute, async (c) =>
    c.json(
      await withdrawExpense(
        c.req.valid("param").id,
        c.get("userId"),
        await requestHiddenProjectIds(c),
      ),
      200,
    ),
  )
  .openapi(listExportsRoute, async (c) =>
    c.json(await listExports(c.get("workspaceId")), 200),
  )
  .openapi(createExportRoute, async (c) => {
    const body = c.req.valid("json");
    const workspaceId = c.get("workspaceId");
    if (body.advanceLock) {
      if (
        !(await hasWorkspacePermission(c, { workspace: ["manage_settings"] }))
      ) {
        throw new HTTPException(403, {
          message: "Moving the lock date needs workspace:manage_settings",
        });
      }
      await assertLockMoveAcknowledged(
        workspaceId,
        body.to,
        body.acknowledgedWarnings,
      );
    }
    const file = await runCostExport({
      workspaceId,
      userId: c.get("userId"),
      from: body.from,
      to: body.to,
      format: body.format,
      withRates: await hasWorkspacePermission(c, { cost_rate: ["read"] }),
      excludedProjectIds: await excludedProjects(c, { cost: ["read"] }),
      hiddenProjectIds: await requestHiddenProjectIds(c),
      advanceLock: Boolean(body.advanceLock),
    });
    return c.body(file.body, 200, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${file.filename}"`,
      "Cache-Control": "no-store",
    });
  })
  .route("/", billingRoutes);

/** Budget warnings the approver accepts. */
function acknowledgedOf(c: { req: { valid: (target: "json") => unknown } }) {
  const body = c.req.valid("json") as
    | { acknowledgedWarnings?: string[] }
    | undefined;
  return body?.acknowledgedWarnings;
}

function noteOf(c: { req: { valid: (target: "json") => unknown } }) {
  const body = c.req.valid("json") as { note?: string } | undefined;
  return body?.note;
}

export default costingApi;

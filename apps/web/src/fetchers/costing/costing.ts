import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";
import { fileNameFromDisposition } from "@/lib/task-export/file-name";

// The Costing app (cost:read, cost_rate:*, expense:*). Every route also
// answers 403 APP_DISABLED while the app is off, which AppGate handles.

type Api = (typeof client)["costing"];
// Read on use, so modules that mock @margaya/libs can still import this file.
const api = (): Api => client.costing;

type Workspace = Api["workspace"][":workspaceId"];
type Project = Api["project"][":projectId"];

export type CostingSettings = InferResponseType<
  Workspace["settings"]["$get"],
  200
>;
export type CostingSettingsInput = InferRequestType<
  Workspace["settings"]["$put"]
>["json"];
export type LockPreview = InferResponseType<
  Workspace["lock-preview"]["$get"],
  200
>;
export type CostRate = InferResponseType<
  Workspace["rates"]["$get"],
  200
>[number];
export type CreateRateInput = InferRequestType<
  Workspace["rates"]["$post"]
>["json"];
export type UpdateRateInput = InferRequestType<
  Workspace["rates"][":rateId"]["$patch"]
>["json"];
export type ExchangeRateList = InferResponseType<
  Workspace["exchange-rates"]["$get"],
  200
>;
export type CreateExchangeRateInput = InferRequestType<
  Workspace["exchange-rates"]["$post"]
>["json"];
export type CostingProjectList = InferResponseType<
  Workspace["projects"]["$get"],
  200
>;
export type ProjectCostSummary = InferResponseType<
  Project["summary"]["$get"],
  200
>;
export type ProjectBudgetInput = InferRequestType<
  Project["budget"]["$put"]
>["json"];
export type CostEntryPage = InferResponseType<Project["entries"]["$get"], 200>;
export type CostEntriesQuery = InferRequestType<
  Project["entries"]["$get"]
>["query"];
export type CostEntry = CostEntryPage["entries"][number];
export type TaskCostSummary = InferResponseType<
  Api["task"][":taskId"]["summary"]["$get"],
  200
>;
export type CreateExpenseInput = InferRequestType<
  Project["expenses"]["$post"]
>["json"];
export type ExpenseList = InferResponseType<Workspace["expenses"]["$get"], 200>;
export type ExpensesQuery = InferRequestType<
  Workspace["expenses"]["$get"]
>["query"];
export type Expense = ExpenseList["expenses"][number];
export type ExpenseStatus = Expense["status"];
export type ExpenseDecision = "approve" | "reject" | "void" | "withdraw";
export type CostExport = InferResponseType<
  Workspace["exports"]["$get"],
  200
>[number];
export type CreateExportInput = InferRequestType<
  Workspace["exports"]["$post"]
>["json"];

async function ok(response: Response) {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
}

export async function getCostingSettings(workspaceId: string) {
  const response = await api().workspace[":workspaceId"].settings.$get({
    param: { workspaceId },
  });
  await ok(response);
  return (await response.json()) as CostingSettings;
}

export async function updateCostingSettings(
  workspaceId: string,
  json: CostingSettingsInput,
) {
  const response = await api().workspace[":workspaceId"].settings.$put({
    param: { workspaceId },
    json,
  });
  await ok(response);
  return (await response.json()) as CostingSettings;
}

export async function previewCostingLock(workspaceId: string, date: string) {
  const response = await api().workspace[":workspaceId"]["lock-preview"].$get({
    param: { workspaceId },
    query: { date },
  });
  await ok(response);
  return (await response.json()) as LockPreview;
}

export async function listCostRates(workspaceId: string) {
  const response = await api().workspace[":workspaceId"].rates.$get({
    param: { workspaceId },
    query: {},
  });
  await ok(response);
  return (await response.json()) as CostRate[];
}

export async function createCostRate(
  workspaceId: string,
  json: CreateRateInput,
) {
  const response = await api().workspace[":workspaceId"].rates.$post({
    param: { workspaceId },
    json,
  });
  await ok(response);
  return (await response.json()) as CostRate;
}

export async function updateCostRate(
  workspaceId: string,
  rateId: string,
  json: UpdateRateInput,
) {
  const response = await api().workspace[":workspaceId"].rates[
    ":rateId"
  ].$patch({ param: { workspaceId, rateId }, json });
  await ok(response);
  return (await response.json()) as CostRate;
}

export async function deleteCostRate(workspaceId: string, rateId: string) {
  const response = await api().workspace[":workspaceId"].rates[
    ":rateId"
  ].$delete({ param: { workspaceId, rateId } });
  await ok(response);
  return response.json();
}

export async function listExchangeRates(workspaceId: string) {
  const response = await api().workspace[":workspaceId"]["exchange-rates"].$get(
    { param: { workspaceId } },
  );
  await ok(response);
  return (await response.json()) as ExchangeRateList;
}

export async function createExchangeRate(
  workspaceId: string,
  json: CreateExchangeRateInput,
) {
  const response = await api().workspace[":workspaceId"][
    "exchange-rates"
  ].$post({ param: { workspaceId }, json });
  await ok(response);
  return (await response.json()) as ExchangeRateList;
}

export async function deleteExchangeRate(
  workspaceId: string,
  exchangeRateId: string,
) {
  const response = await api().workspace[":workspaceId"]["exchange-rates"][
    ":exchangeRateId"
  ].$delete({ param: { workspaceId, exchangeRateId } });
  await ok(response);
  return response.json();
}

export async function listCostingProjects(workspaceId: string) {
  const response = await api().workspace[":workspaceId"].projects.$get({
    param: { workspaceId },
  });
  await ok(response);
  return (await response.json()) as CostingProjectList;
}

export async function getProjectCosts(projectId: string) {
  const response = await api().project[":projectId"].summary.$get({
    param: { projectId },
  });
  await ok(response);
  return (await response.json()) as ProjectCostSummary;
}

export async function setProjectBudget(
  projectId: string,
  json: ProjectBudgetInput,
) {
  const response = await api().project[":projectId"].budget.$put({
    param: { projectId },
    json,
  });
  await ok(response);
  return response.json();
}

/** Costs the project's finished time that has no cost yet. */
export async function priceProjectTime(projectId: string) {
  const response = await api().project[":projectId"]["price-time"].$post({
    param: { projectId },
  });
  await ok(response);
  return response.json();
}

export async function listProjectCostEntries(
  projectId: string,
  query: CostEntriesQuery,
) {
  const response = await api().project[":projectId"].entries.$get({
    param: { projectId },
    query,
  });
  await ok(response);
  return (await response.json()) as CostEntryPage;
}

export async function getTaskCosts(taskId: string) {
  const response = await api().task[":taskId"].summary.$get({
    param: { taskId },
  });
  await ok(response);
  return (await response.json()) as TaskCostSummary;
}

export async function createExpense(
  projectId: string,
  json: CreateExpenseInput,
) {
  const response = await api().project[":projectId"].expenses.$post({
    param: { projectId },
    json,
  });
  await ok(response);
  return (await response.json()) as Expense;
}

export async function listExpenses(workspaceId: string, query: ExpensesQuery) {
  const response = await api().workspace[":workspaceId"].expenses.$get({
    param: { workspaceId },
    query,
  });
  await ok(response);
  return (await response.json()) as ExpenseList;
}

export async function decideExpense(
  id: string,
  decision: ExpenseDecision,
  note?: string,
  /** Budget warnings accepted; only approving meets them. */
  acknowledgedWarnings?: string[],
) {
  const json = note ? { note } : {};
  const routes = api().expense[":id"];
  const param = { id };
  const response =
    decision === "approve"
      ? await routes.approve.$post({
          param,
          json: { ...json, acknowledgedWarnings },
        })
      : decision === "reject"
        ? await routes.reject.$post({ param, json })
        : decision === "void"
          ? await routes.void.$post({ param, json })
          : await routes.withdraw.$post({ param, json });
  await ok(response);
  return (await response.json()) as Expense;
}

export async function listCostExports(workspaceId: string) {
  const response = await api().workspace[":workspaceId"].exports.$get({
    param: { workspaceId },
  });
  await ok(response);
  return (await response.json()) as CostExport[];
}

/** Runs an export and returns the CSV file it wrote. */
export async function createCostExport(
  workspaceId: string,
  json: CreateExportInput,
) {
  const response = await api().workspace[":workspaceId"].exports.$post({
    param: { workspaceId },
    json,
  });
  await ok(response);
  const blob = await response.blob();
  const fileName = fileNameFromDisposition(
    response.headers.get("Content-Disposition"),
    `costs-${json.from}-${json.to}.csv`,
  );
  return { blob, fileName };
}

type Billing = Workspace["billing"];
export type BillingPreview = InferResponseType<Billing["preview"]["$get"], 200>;
export type BillingPreviewQuery = InferRequestType<
  Billing["preview"]["$get"]
>["query"];
export type BillingRunInput = InferRequestType<
  Billing["runs"]["$post"]
>["json"];
export type BillingRun = InferResponseType<Billing["runs"]["$post"], 200>;

/** What a billing run would put on draft invoices. */
export async function previewBilling(
  workspaceId: string,
  query: BillingPreviewQuery,
) {
  const response = await api().workspace[":workspaceId"].billing.preview.$get({
    param: { workspaceId },
    query,
  });
  await ok(response);
  return (await response.json()) as BillingPreview;
}

/** Drafts the invoices; the key makes a retry of the same run count once. */
export async function runBilling(
  workspaceId: string,
  json: BillingRunInput,
  idempotencyKey: string,
) {
  const response = await api().workspace[":workspaceId"].billing.runs.$post(
    { param: { workspaceId }, json },
    { headers: { "Idempotency-Key": idempotencyKey } },
  );
  await ok(response);
  return (await response.json()) as BillingRun;
}

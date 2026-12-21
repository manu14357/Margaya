import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";
import { fileNameFromDisposition } from "@/lib/task-export/file-name";

// The Maintenance app: work centers and processes (work_center:read/manage),
// maintenance orders, floor requests, preventive plans, failure modes, KPIs
// and the scoreboard (maintenance:*). Every route answers 403 APP_DISABLED
// while the app is off.

type Api = (typeof client)["maintenance"];
// Read on use, so modules that mock @margaya/libs can still import this file.
const api = (): Api => client.maintenance;
type W = Api["workspace"][":workspaceId"];

export type WorkCenterList = InferResponseType<W["work-centers"]["$get"], 200>;
export type WorkCenter = InferResponseType<
  Api["work-centers"][":id"]["$get"],
  200
>;
export type WorkCenterQuery = InferRequestType<
  W["work-centers"]["$get"]
>["query"];
export type CreateWorkCenterInput = InferRequestType<
  W["work-centers"]["$post"]
>["json"];
export type UpdateWorkCenterInput = InferRequestType<
  Api["work-centers"][":id"]["$patch"]
>["json"];
export type WorkCenterDeleteResult = InferResponseType<
  Api["work-centers"][":id"]["$delete"],
  200
>;
export type WorkCenterImportResult = InferResponseType<
  W["work-centers"]["import"]["$post"],
  200
>;
export type ProcessList = InferResponseType<W["processes"]["$get"], 200>;
export type MaintenanceProcess = ProcessList["items"][number];
export type CreateProcessInput = InferRequestType<
  W["processes"]["$post"]
>["json"];
export type UpdateProcessInput = InferRequestType<
  Api["processes"][":id"]["$patch"]
>["json"];
export type FailureModeList = InferResponseType<
  W["failure-modes"]["$get"],
  200
>;
export type FailureMode = FailureModeList["items"][number];
export type CreateFailureModeInput = InferRequestType<
  W["failure-modes"]["$post"]
>["json"];
export type UpdateFailureModeInput = InferRequestType<
  Api["failure-modes"][":id"]["$patch"]
>["json"];
export type MaintenanceSettings = InferResponseType<W["settings"]["$get"], 200>;
export type UpdateSettingsInput = InferRequestType<
  W["settings"]["$put"]
>["json"];
export type OrderList = InferResponseType<W["orders"]["$get"], 200>;
export type MaintenanceOrder = InferResponseType<
  Api["orders"][":id"]["$get"],
  200
>;
export type OrderQuery = InferRequestType<W["orders"]["$get"]>["query"];
export type CreateOrderInput = InferRequestType<Api["orders"]["$post"]>["json"];
export type UpdateOrderInput = InferRequestType<
  Api["orders"][":id"]["$patch"]
>["json"];
export type FloorRequestInput = InferRequestType<
  W["requests"]["$post"]
>["json"];
export type PlanList = InferResponseType<W["plans"]["$get"], 200>;
export type MaintenancePlan = InferResponseType<
  Api["plans"][":id"]["$get"],
  200
>;
export type PlanQuery = InferRequestType<W["plans"]["$get"]>["query"];
export type CreatePlanInput = InferRequestType<W["plans"]["$post"]>["json"];
export type UpdatePlanInput = InferRequestType<
  Api["plans"][":id"]["$patch"]
>["json"];
export type GenerateResult = InferResponseType<
  Api["plans"][":id"]["generate-now"]["$post"],
  200
>;
export type MaintenanceKpis = InferResponseType<W["kpis"]["$get"], 200>;
export type KpiQuery = InferRequestType<W["kpis"]["$get"]>["query"];
export type MaintenanceOee = InferResponseType<W["oee"]["$get"], 200>;
export type OeeQuery = InferRequestType<W["oee"]["$get"]>["query"];
export type Scoreboard = InferResponseType<W["scoreboard"]["$get"], 200>;
export type ScoreboardQuery = InferRequestType<
  W["scoreboard"]["$get"]
>["query"];
export type MaintenanceSummary = InferResponseType<
  Api["assets"][":assetId"]["summary"]["$get"],
  200
>;
export type OrderStatus = MaintenanceOrder["status"];
export type OrderImpact = MaintenanceOrder["impact"];
export type PlanFrequency = MaintenancePlan["frequency"];
export type ProcessType = MaintenanceProcess["type"];
export type FailureModeType = FailureMode["type"];

async function ok(response: Response) {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
}

async function json<T>(response: Response): Promise<T> {
  await ok(response);
  return (await response.json()) as T;
}

const ws = () => api().workspace[":workspaceId"];
const wsParam = (workspaceId: string) => ({ param: { workspaceId } });

// --- work centers -----------------------------------------------------------

export async function listWorkCenters(
  workspaceId: string,
  query: WorkCenterQuery,
) {
  return json<WorkCenterList>(
    await ws()["work-centers"].$get({ ...wsParam(workspaceId), query }),
  );
}

export async function getWorkCenter(id: string) {
  return json<WorkCenter>(
    await api()["work-centers"][":id"].$get({ param: { id } }),
  );
}

export async function createWorkCenter(
  workspaceId: string,
  input: CreateWorkCenterInput,
) {
  return json<WorkCenter>(
    await ws()["work-centers"].$post({ ...wsParam(workspaceId), json: input }),
  );
}

export async function updateWorkCenter(
  id: string,
  input: UpdateWorkCenterInput,
) {
  return json<WorkCenter>(
    await api()["work-centers"][":id"].$patch({ param: { id }, json: input }),
  );
}

export async function setWorkCenterActive(id: string, active: boolean) {
  const route = api()["work-centers"][":id"];
  return json<WorkCenter>(
    active
      ? await route.activate.$post({ param: { id } })
      : await route.deactivate.$post({ param: { id } }),
  );
}

export async function deleteWorkCenter(id: string) {
  return json<WorkCenterDeleteResult>(
    await api()["work-centers"][":id"].$delete({ param: { id } }),
  );
}

export async function importWorkCenters(
  workspaceId: string,
  csv: string,
  dryRun: boolean,
) {
  return json<WorkCenterImportResult>(
    await ws()["work-centers"].import.$post({
      ...wsParam(workspaceId),
      json: { csv, dryRun },
    }),
  );
}

export async function exportWorkCenters(workspaceId: string) {
  const response = await ws()["work-centers"].export.$get(wsParam(workspaceId));
  await ok(response);
  const blob = await response.blob();
  const fileName = fileNameFromDisposition(
    response.headers.get("Content-Disposition"),
    "work-centers.csv",
  );
  return { blob, fileName };
}

export async function getWorkCenterSummary(id: string) {
  return json<MaintenanceSummary>(
    await api()["work-centers"][":id"].summary.$get({ param: { id } }),
  );
}

export async function getAssetMaintenanceSummary(assetId: string) {
  return json<MaintenanceSummary>(
    await api().assets[":assetId"].summary.$get({ param: { assetId } }),
  );
}

// --- processes --------------------------------------------------------------

export async function listProcesses(workspaceId: string) {
  return json<ProcessList>(await ws().processes.$get(wsParam(workspaceId)));
}

export async function createProcess(
  workspaceId: string,
  input: CreateProcessInput,
) {
  return json<MaintenanceProcess>(
    await ws().processes.$post({ ...wsParam(workspaceId), json: input }),
  );
}

export async function updateProcess(id: string, input: UpdateProcessInput) {
  return json<MaintenanceProcess>(
    await api().processes[":id"].$patch({ param: { id }, json: input }),
  );
}

export async function deleteProcess(id: string) {
  await ok(await api().processes[":id"].$delete({ param: { id } }));
}

// --- failure modes and settings ---------------------------------------------

export async function listFailureModes(workspaceId: string) {
  return json<FailureModeList>(
    await ws()["failure-modes"].$get(wsParam(workspaceId)),
  );
}

export async function createFailureMode(
  workspaceId: string,
  input: CreateFailureModeInput,
) {
  return json<FailureMode>(
    await ws()["failure-modes"].$post({ ...wsParam(workspaceId), json: input }),
  );
}

export async function updateFailureMode(
  id: string,
  input: UpdateFailureModeInput,
) {
  return json<FailureMode>(
    await api()["failure-modes"][":id"].$patch({ param: { id }, json: input }),
  );
}

export async function deleteFailureMode(id: string) {
  await ok(await api()["failure-modes"][":id"].$delete({ param: { id } }));
}

export async function getMaintenanceSettings(workspaceId: string) {
  return json<MaintenanceSettings>(
    await ws().settings.$get(wsParam(workspaceId)),
  );
}

export async function updateMaintenanceSettings(
  workspaceId: string,
  input: UpdateSettingsInput,
) {
  return json<MaintenanceSettings>(
    await ws().settings.$put({ ...wsParam(workspaceId), json: input }),
  );
}

// --- orders -----------------------------------------------------------------

export async function listOrders(workspaceId: string, query: OrderQuery) {
  return json<OrderList>(
    await ws().orders.$get({ ...wsParam(workspaceId), query }),
  );
}

export async function getOrder(id: string) {
  return json<MaintenanceOrder>(
    await api().orders[":id"].$get({ param: { id } }),
  );
}

export async function getTaskOrder(taskId: string) {
  const response = await api().task[":taskId"].$get({ param: { taskId } });
  // Most tasks are not orders: a 404 is an answer, not a failure.
  if (response.status === 404) return null;
  return json<MaintenanceOrder>(response);
}

export async function createOrder(input: CreateOrderInput) {
  return json<MaintenanceOrder>(await api().orders.$post({ json: input }));
}

export async function createFloorRequest(
  workspaceId: string,
  input: FloorRequestInput,
) {
  return json<MaintenanceOrder>(
    await ws().requests.$post({ ...wsParam(workspaceId), json: input }),
  );
}

export async function updateOrder(id: string, input: UpdateOrderInput) {
  return json<MaintenanceOrder>(
    await api().orders[":id"].$patch({ param: { id }, json: input }),
  );
}

export async function deleteOrder(id: string) {
  await ok(await api().orders[":id"].$delete({ param: { id } }));
}

// --- plans ------------------------------------------------------------------

export async function listPlans(workspaceId: string, query: PlanQuery) {
  return json<PlanList>(
    await ws().plans.$get({ ...wsParam(workspaceId), query }),
  );
}

export async function getPlan(id: string) {
  return json<MaintenancePlan>(
    await api().plans[":id"].$get({ param: { id } }),
  );
}

export async function createPlan(workspaceId: string, input: CreatePlanInput) {
  return json<MaintenancePlan>(
    await ws().plans.$post({ ...wsParam(workspaceId), json: input }),
  );
}

export async function updatePlan(id: string, input: UpdatePlanInput) {
  return json<MaintenancePlan>(
    await api().plans[":id"].$patch({ param: { id }, json: input }),
  );
}

export async function deletePlan(id: string) {
  await ok(await api().plans[":id"].$delete({ param: { id } }));
}

export async function generatePlanNow(id: string) {
  return json<GenerateResult>(
    await api().plans[":id"]["generate-now"].$post({ param: { id } }),
  );
}

// --- KPIs and scoreboard ----------------------------------------------------

export async function getMaintenanceKpis(workspaceId: string, query: KpiQuery) {
  return json<MaintenanceKpis>(
    await ws().kpis.$get({ ...wsParam(workspaceId), query }),
  );
}

export async function getMaintenanceOee(workspaceId: string, query: OeeQuery) {
  return json<MaintenanceOee>(
    await ws().oee.$get({ ...wsParam(workspaceId), query }),
  );
}

export async function getMaintenanceScoreboard(
  workspaceId: string,
  query: ScoreboardQuery,
) {
  return json<Scoreboard>(
    await ws().scoreboard.$get({ ...wsParam(workspaceId), query }),
  );
}

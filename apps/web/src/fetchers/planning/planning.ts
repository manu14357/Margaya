import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// Material planning: runs, the worklist, planned orders, the grids, expected
// demand, and the item, sales and shipping helpers. A run only suggests:
// real orders are made when a person applies a suggestion.

const planning = () => client.planning[":workspaceId"];
type Planning = ReturnType<typeof planning>;
const planned = () => planning()["planned-orders"][":plannedOrderId"];
const itemSite = () => planning().items[":itemId"].sites[":siteId"];
const forecastPair = () => planning().forecast[":itemId"][":siteId"];

export type PlanningSettings = InferResponseType<
  Planning["settings"]["$get"],
  200
>;
export type UpdatePlanningSettings = InferRequestType<
  Planning["settings"]["$patch"]
>["json"];
export type ItemPlanning = InferResponseType<
  ReturnType<typeof itemSite>["$get"],
  200
>;
export type UpdateItemPlanning = InferRequestType<
  ReturnType<typeof itemSite>["$patch"]
>["json"];
export type PlanningRuns = InferResponseType<Planning["runs"]["$get"], 200>;
export type PlanningRun = PlanningRuns["runs"][number];
export type PlanningActions = InferResponseType<
  Planning["actions"]["$get"],
  200
>;
export type PlanningAction = PlanningActions["actions"][number];
export type PlanningReason = NonNullable<PlanningAction["reason"]>;
export type ActionsQuery = {
  status?: "open" | "applied" | "dismissed" | "all";
  kind?: PlanningAction["kind"];
  siteId?: string;
  itemId?: string;
  q?: string;
};
export type ApplyResult = InferResponseType<
  Planning["actions"]["apply"]["$post"],
  200
>["results"][number];
export type PlannedOrders = InferResponseType<
  Planning["planned-orders"]["$get"],
  200
>;
export type PlannedOrder = PlannedOrders["plannedOrders"][number];
export type UpdatePlannedOrder = InferRequestType<
  ReturnType<typeof planned>["$patch"]
>["json"];
export type ConvertResult = InferResponseType<
  Planning["planned-orders"]["convert"]["$post"],
  200
>["results"][number];
export type PlanningGrid = InferResponseType<Planning["grid"]["$get"], 200>;
export type PlanningGridRow = PlanningGrid["rows"][number];
export type GridQuery = {
  kind: "make" | "buy";
  siteId?: string;
  weeks?: string;
  q?: string;
  attention?: "true" | "false";
};
export type PlanningCell = InferResponseType<
  Planning["grid"]["cell"]["$get"],
  200
>;
export type DemandForecast = InferResponseType<
  Planning["forecast"]["$get"],
  200
>;
export type ForecastQuery = {
  siteId?: string;
  from?: string;
  weeks?: string;
  q?: string;
};
export type ForecastImport = InferResponseType<
  Planning["forecast"]["import"]["$post"],
  200
>;
export type ItemBuild = InferResponseType<
  Planning["items"][":itemId"]["build"]["$get"],
  200
>;
export type DeliveryCheck = InferResponseType<
  Planning["delivery"]["$get"],
  200
>;
export type DeliveryQuery = {
  itemId: string;
  siteId?: string;
  quantity: string;
  date?: string;
  salesOrderId?: string;
};
export type OutboundSchedule = InferResponseType<
  Planning["outbound"]["$get"],
  200
>;
export type OutboundLine = OutboundSchedule["lines"][number];

async function json<T>(response: {
  ok: boolean;
  status: number;
  text: () => Promise<string>;
  json: () => Promise<unknown>;
}): Promise<T> {
  if (!response.ok) throw new HttpError(response.status, await response.text());
  return (await response.json()) as T;
}

async function done(response: {
  ok: boolean;
  status: number;
  text: () => Promise<string>;
}) {
  if (!response.ok) throw new HttpError(response.status, await response.text());
}

export async function getPlanningSettings(workspaceId: string) {
  return json<PlanningSettings>(
    await planning().settings.$get({ param: { workspaceId } }),
  );
}

export async function updatePlanningSettings(
  workspaceId: string,
  body: UpdatePlanningSettings,
) {
  return json<PlanningSettings>(
    await planning().settings.$patch({ param: { workspaceId }, json: body }),
  );
}

export async function getItemPlanning(
  workspaceId: string,
  itemId: string,
  siteId: string,
) {
  return json<ItemPlanning>(
    await itemSite().$get({ param: { workspaceId, itemId, siteId } }),
  );
}

export async function updateItemPlanning(
  workspaceId: string,
  itemId: string,
  siteId: string,
  body: UpdateItemPlanning,
) {
  return json<ItemPlanning>(
    await itemSite().$patch({
      param: { workspaceId, itemId, siteId },
      json: body,
    }),
  );
}

export async function getPlanningRuns(workspaceId: string) {
  return json<PlanningRuns>(
    await planning().runs.$get({ param: { workspaceId } }),
  );
}

export async function startPlanningRun(workspaceId: string) {
  return json<PlanningRun>(
    await planning().runs.$post({ param: { workspaceId } }),
  );
}

export async function getPlanningActions(
  workspaceId: string,
  query: ActionsQuery,
) {
  return json<PlanningActions>(
    await planning().actions.$get({ param: { workspaceId }, query }),
  );
}

/** Rows one request may act on; a list shows up to 500. */
const BULK = 200;

/**
 * Sends ids in requests of at most 200, one after another, and joins the
 * answers. When a later request fails, what the earlier ones did stands:
 * `rest` holds the ids nothing was done for, and `error` why.
 */
export async function inChunks<Answer>(
  ids: readonly string[],
  send: (part: string[]) => Promise<Answer>,
): Promise<{ answers: Answer[]; rest: string[]; error: unknown }> {
  const answers: Answer[] = [];
  for (let start = 0; start < ids.length; start += BULK) {
    try {
      answers.push(await send(ids.slice(start, start + BULK)));
    } catch (error) {
      if (answers.length === 0) throw error;
      return { answers, rest: ids.slice(start), error };
    }
  }
  return { answers, rest: [], error: null };
}

const failedRows = (rest: readonly string[], error: unknown) =>
  rest.map((id) => ({
    id,
    outcome: "failed" as const,
    message: error instanceof Error ? error.message : null,
    order: null,
  }));

export async function applyPlanningActions(
  workspaceId: string,
  ids: string[],
): Promise<ApplyResult[]> {
  const { answers, rest, error } = await inChunks(ids, async (part) =>
    json<{ results: ApplyResult[] }>(
      await planning().actions.apply.$post({
        param: { workspaceId },
        json: { ids: part },
      }),
    ),
  );
  return [...answers.flatMap((one) => one.results), ...failedRows(rest, error)];
}

export async function decidePlanningActions(
  workspaceId: string,
  ids: string[],
  decision: "dismissed" | "reopened",
): Promise<{ changed: number; left: number; error: unknown }> {
  const { answers, rest, error } = await inChunks(ids, async (part) =>
    json<{ changed: number }>(
      await planning().actions.decide.$post({
        param: { workspaceId },
        json: { ids: part, decision },
      }),
    ),
  );
  return {
    changed: answers.reduce((sum, one) => sum + one.changed, 0),
    left: rest.length,
    error,
  };
}

export async function getPlannedOrders(
  workspaceId: string,
  query: {
    status?: PlannedOrder["status"] | "open";
    kind?: "make" | "buy";
    siteId?: string;
    q?: string;
  },
) {
  return json<PlannedOrders>(
    await planning()["planned-orders"].$get({ param: { workspaceId }, query }),
  );
}

export async function updatePlannedOrder(
  workspaceId: string,
  plannedOrderId: string,
  body: UpdatePlannedOrder,
) {
  return json<PlannedOrders>(
    await planned().$patch({
      param: { workspaceId, plannedOrderId },
      json: body,
    }),
  );
}

export async function deletePlannedOrder(
  workspaceId: string,
  plannedOrderId: string,
) {
  return json<PlannedOrders>(
    await planned().$delete({ param: { workspaceId, plannedOrderId } }),
  );
}

export async function convertPlannedOrders(
  workspaceId: string,
  ids: string[],
): Promise<ConvertResult[]> {
  const { answers, rest, error } = await inChunks(ids, async (part) =>
    json<{ results: ConvertResult[] }>(
      await planning()["planned-orders"].convert.$post({
        param: { workspaceId },
        json: { ids: part },
      }),
    ),
  );
  return [...answers.flatMap((one) => one.results), ...failedRows(rest, error)];
}

export async function getPlanningGrid(workspaceId: string, query: GridQuery) {
  return json<PlanningGrid>(
    await planning().grid.$get({ param: { workspaceId }, query }),
  );
}

export async function getPlanningCell(
  workspaceId: string,
  query: { itemId: string; siteId: string; week: string },
) {
  return json<PlanningCell>(
    await planning().grid.cell.$get({ param: { workspaceId }, query }),
  );
}

export async function getDemandForecast(
  workspaceId: string,
  query: ForecastQuery,
) {
  return json<DemandForecast>(
    await planning().forecast.$get({ param: { workspaceId }, query }),
  );
}

export async function saveDemandForecast(
  workspaceId: string,
  itemId: string,
  siteId: string,
  cells: { week: string; quantity: string }[],
) {
  await done(
    await forecastPair().$put({
      param: { workspaceId, itemId, siteId },
      json: { cells },
    }),
  );
}

export async function clearDemandForecast(
  workspaceId: string,
  itemId: string,
  siteId: string,
) {
  await done(
    await forecastPair().$delete({ param: { workspaceId, itemId, siteId } }),
  );
}

export async function importDemandForecast(workspaceId: string, csv: string) {
  return json<ForecastImport>(
    await planning().forecast.import.$post({
      param: { workspaceId },
      json: { csv },
    }),
  );
}

export async function getItemBuild(
  workspaceId: string,
  itemId: string,
  query: { siteId?: string; quantity?: string; due?: string },
) {
  return json<ItemBuild>(
    await planning().items[":itemId"].build.$get({
      param: { workspaceId, itemId },
      query,
    }),
  );
}

export async function checkDeliveryDate(
  workspaceId: string,
  query: DeliveryQuery,
) {
  return json<DeliveryCheck>(
    await planning().delivery.$get({ param: { workspaceId }, query }),
  );
}

export async function getOutboundSchedule(
  workspaceId: string,
  query: { days?: string; siteId?: string },
) {
  return json<OutboundSchedule>(
    await planning().outbound.$get({ param: { workspaceId }, query }),
  );
}

import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { json } from "@/fetchers/lots/lots";
import { HttpError } from "@/lib/http-error";

// Planned service on customer units, and the units' running hours. Holds no
// prices. Every route answers 403 APP_DISABLED while the Service app is off.

const root = () => client.service[":workspaceId"];
type Root = ReturnType<typeof root>;
const one = () => root().plans[":planId"];
type One = ReturnType<typeof one>;
type Meter = Root["units"][":unitId"]["hours"];

export type PlanList = InferResponseType<Root["plans"]["$get"], 200>;
export type ServicePlan = PlanList["plans"][number];
export type PlanQuery = InferRequestType<Root["plans"]["$get"]>["query"];
export type CreatePlanInput = InferRequestType<Root["plans"]["$post"]>["json"];
export type UpdatePlanInput = InferRequestType<One["$patch"]>["json"];
export type PlanRun = InferResponseType<One["run"]["$post"], 200>;
export type MeterInput = InferRequestType<Meter["$post"]>["json"];
export type MeterReading = InferResponseType<Meter["$post"], 200>;
export type PlanRef = { workspaceId: string; planId: string };

export async function listPlans(workspaceId: string, query: PlanQuery) {
  return json<PlanList>(
    await root().plans.$get({ param: { workspaceId }, query }),
  );
}

export async function createPlan(workspaceId: string, input: CreatePlanInput) {
  return json<ServicePlan>(
    await root().plans.$post({ param: { workspaceId }, json: input }),
  );
}

export async function updatePlan(param: PlanRef, input: UpdatePlanInput) {
  return json<ServicePlan>(await one().$patch({ param, json: input }));
}

export async function deletePlan(param: PlanRef) {
  const response = await one().$delete({ param });
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
}

export async function runPlan(param: PlanRef) {
  return json<PlanRun>(
    await one().run.$post({
      param,
      json: { idempotencyKey: `plan-${crypto.randomUUID()}` },
    }),
  );
}

export async function readMeter(
  param: { workspaceId: string; unitId: string },
  input: MeterInput,
) {
  return json<MeterReading>(
    await root().units[":unitId"].hours.$post({ param, json: input }),
  );
}

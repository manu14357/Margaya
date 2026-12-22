import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// Inspection plans, AQL sampling, control plans and inspection lots of the
// Quality app (inspection_plan:*, quality_issue:create/update for lots).
// Every route answers 403 APP_DISABLED while the app is off.

type Api = (typeof client)["quality"];
// Read on use, so modules that mock @margaya/libs can still import this file.
const api = (): Api => client.quality;
type Ws = Api["workspace"][":workspaceId"];
type Plan = Api["inspection-plan"][":planId"];
type Lot = Api["inspection-lot"][":lotId"];

export type PlanList = InferResponseType<Ws["inspection-plans"]["$get"], 200>;
export type PlanSummary = PlanList["plans"][number];
export type PlanListQuery = InferRequestType<
  Ws["inspection-plans"]["$get"]
>["query"];
export type PlanDetail = InferResponseType<Plan["$get"], 200>;
export type Characteristic = PlanDetail["characteristics"][number];
export type CreatePlanInput = InferRequestType<
  Ws["inspection-plans"]["$post"]
>["json"];
export type UpdatePlanInput = InferRequestType<Plan["$patch"]>["json"];
export type CharacteristicInput = NonNullable<
  UpdatePlanInput["characteristics"]
>[number];
export type ControlPlan = InferResponseType<
  Ws["control-plans"][":itemId"]["$get"],
  200
>;
export type SamplingPreview = InferResponseType<
  Ws["inspection-sampling"]["$get"],
  200
>;
export type LotList = InferResponseType<Ws["inspection-lots"]["$get"], 200>;
export type LotSummary = LotList["lots"][number];
export type LotListQuery = InferRequestType<
  Ws["inspection-lots"]["$get"]
>["query"];
export type CreateLotInput = InferRequestType<
  Ws["inspection-lots"]["$post"]
>["json"];
export type LotDetail = InferResponseType<Lot["$get"], 200>;
export type LotCharacteristic = LotDetail["characteristics"][number];
export type Measurement = LotDetail["measurements"][number];
export type RecordReadingsInput = InferRequestType<
  Lot["readings"]["$put"]
>["json"];
export type ReadingInput = RecordReadingsInput["readings"][number];
export type DecideLotInput = InferRequestType<Lot["decide"]["$post"]>["json"];
export type ReviewLotInput = InferRequestType<Lot["review"]["$post"]>["json"];

async function json<T>(response: Response): Promise<T> {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return (await response.json()) as T;
}

// --- plans -------------------------------------------------------------------

export async function listInspectionPlans(
  workspaceId: string,
  query: PlanListQuery,
) {
  return json<PlanList>(
    await api().workspace[":workspaceId"]["inspection-plans"].$get({
      param: { workspaceId },
      query,
    }),
  );
}

export async function createInspectionPlan(
  workspaceId: string,
  body: CreatePlanInput,
) {
  return json<PlanDetail>(
    await api().workspace[":workspaceId"]["inspection-plans"].$post({
      param: { workspaceId },
      json: body,
    }),
  );
}

export async function getInspectionPlan(planId: string) {
  return json<PlanDetail>(
    await api()["inspection-plan"][":planId"].$get({ param: { planId } }),
  );
}

export async function updateInspectionPlan(
  planId: string,
  body: UpdatePlanInput,
) {
  return json<PlanDetail>(
    await api()["inspection-plan"][":planId"].$patch({
      param: { planId },
      json: body,
    }),
  );
}

export async function deleteInspectionPlan(planId: string) {
  return json<{ deleted: true }>(
    await api()["inspection-plan"][":planId"].$delete({ param: { planId } }),
  );
}

export async function planStep(
  planId: string,
  step: "activate" | "revise" | "archive",
) {
  const route = api()["inspection-plan"][":planId"];
  const call =
    step === "activate"
      ? route.activate.$post({ param: { planId } })
      : step === "revise"
        ? route.revise.$post({ param: { planId } })
        : route.archive.$post({ param: { planId } });
  return json<PlanDetail>(await call);
}

export async function getControlPlan(workspaceId: string, itemId: string) {
  return json<ControlPlan>(
    await api().workspace[":workspaceId"]["control-plans"][":itemId"].$get({
      param: { workspaceId, itemId },
    }),
  );
}

export async function previewSampling(
  workspaceId: string,
  query: { lotSize: string; level: string; aql: string },
) {
  return json<SamplingPreview>(
    await api().workspace[":workspaceId"]["inspection-sampling"].$get({
      param: { workspaceId },
      query: query as InferRequestType<
        Ws["inspection-sampling"]["$get"]
      >["query"],
    }),
  );
}

// --- lots --------------------------------------------------------------------

export async function listInspectionLots(
  workspaceId: string,
  query: LotListQuery,
) {
  return json<LotList>(
    await api().workspace[":workspaceId"]["inspection-lots"].$get({
      param: { workspaceId },
      query,
    }),
  );
}

export async function createInspectionLot(
  workspaceId: string,
  body: CreateLotInput,
) {
  return json<LotDetail>(
    await api().workspace[":workspaceId"]["inspection-lots"].$post({
      param: { workspaceId },
      json: body,
    }),
  );
}

export async function getInspectionLot(lotId: string) {
  return json<LotDetail>(
    await api()["inspection-lot"][":lotId"].$get({ param: { lotId } }),
  );
}

export async function recordReadings(lotId: string, body: RecordReadingsInput) {
  return json<LotDetail>(
    await api()["inspection-lot"][":lotId"].readings.$put({
      param: { lotId },
      json: body,
    }),
  );
}

export type SampleLabelInput = InferRequestType<
  Lot["samples"]["$post"]
>["json"];

/** Names a sample by a scanned serial; without a sample number, finds one. */
export async function labelSample(lotId: string, body: SampleLabelInput) {
  return json<{ sampleIndex: number; added: boolean; lot: LotDetail }>(
    await api()["inspection-lot"][":lotId"].samples.$post({
      param: { lotId },
      json: body,
    }),
  );
}

export async function decideLot(lotId: string, body: DecideLotInput) {
  return json<LotDetail>(
    await api()["inspection-lot"][":lotId"].decide.$post({
      param: { lotId },
      json: body,
    }),
  );
}

export async function reviewLot(lotId: string, body: ReviewLotInput) {
  return json<LotDetail>(
    await api()["inspection-lot"][":lotId"].review.$post({
      param: { lotId },
      json: body,
    }),
  );
}

export async function cancelLot(lotId: string, reason: string) {
  return json<LotDetail>(
    await api()["inspection-lot"][":lotId"].cancel.$post({
      param: { lotId },
      json: { reason },
    }),
  );
}

export async function openLotIssue(lotId: string, projectId?: string) {
  return json<{ issueId: string }>(
    await api()["inspection-lot"][":lotId"].issue.$post({
      param: { lotId },
      json: projectId ? { projectId } : {},
    }),
  );
}

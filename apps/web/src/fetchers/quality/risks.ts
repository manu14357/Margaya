import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// The risk register and FMEAs of the Quality app (risk:*). Actions on
// either are linked tasks, through the app-record task routes.

type Api = (typeof client)["quality"];
// Read on use, so modules that mock @margaya/libs can still import this file.
const api = (): Api => client.quality;
type WsRisks = Api["workspace"][":workspaceId"]["risks"];
type WsFmeas = Api["workspace"][":workspaceId"]["fmeas"];
type Risk = Api["risk"][":riskId"];
type Fmea = Api["fmea"][":fmeaId"];

export type RiskList = InferResponseType<WsRisks["$get"], 200>;
export type RiskSummary = RiskList["risks"][number];
export type RiskListQuery = InferRequestType<WsRisks["$get"]>["query"];
export type RiskStatus = RiskSummary["status"];
export type RiskBand = RiskSummary["band"];
export type RiskKind = RiskSummary["kind"];
export type RiskTargetType = NonNullable<RiskSummary["target"]>["type"];
export type CreateRiskInput = InferRequestType<WsRisks["$post"]>["json"];
export type UpdateRiskInput = InferRequestType<Risk["$patch"]>["json"];
export type FmeaList = InferResponseType<WsFmeas["$get"], 200>;
export type FmeaSummary = FmeaList["fmeas"][number];
export type FmeaListQuery = InferRequestType<WsFmeas["$get"]>["query"];
export type FmeaDetail = InferResponseType<Fmea["$get"], 200>;
export type FmeaRow = FmeaDetail["rows"][number];
export type CreateFmeaInput = InferRequestType<WsFmeas["$post"]>["json"];
export type UpdateFmeaInput = InferRequestType<Fmea["$patch"]>["json"];
export type CreateFmeaRowInput = InferRequestType<
  Fmea["rows"]["$post"]
>["json"];
export type UpdateFmeaRowInput = InferRequestType<
  Fmea["rows"][":rowId"]["$patch"]
>["json"];

async function json<T>(response: Response): Promise<T> {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return (await response.json()) as T;
}

export async function listRisks(workspaceId: string, query: RiskListQuery) {
  return json<RiskList>(
    await api().workspace[":workspaceId"].risks.$get({
      param: { workspaceId },
      query,
    }),
  );
}

export async function createRisk(workspaceId: string, body: CreateRiskInput) {
  return json<RiskSummary>(
    await api().workspace[":workspaceId"].risks.$post({
      param: { workspaceId },
      json: body,
    }),
  );
}

export async function getRisk(riskId: string) {
  return json<RiskSummary>(
    await api().risk[":riskId"].$get({ param: { riskId } }),
  );
}

export async function updateRisk(riskId: string, body: UpdateRiskInput) {
  return json<RiskSummary>(
    await api().risk[":riskId"].$patch({ param: { riskId }, json: body }),
  );
}

export async function deleteRisk(riskId: string) {
  await json<{ ok: true }>(
    await api().risk[":riskId"].$delete({ param: { riskId } }),
  );
}

export async function listFmeas(workspaceId: string, query: FmeaListQuery) {
  return json<FmeaList>(
    await api().workspace[":workspaceId"].fmeas.$get({
      param: { workspaceId },
      query,
    }),
  );
}

export async function createFmea(workspaceId: string, body: CreateFmeaInput) {
  return json<FmeaDetail>(
    await api().workspace[":workspaceId"].fmeas.$post({
      param: { workspaceId },
      json: body,
    }),
  );
}

export async function getFmea(fmeaId: string) {
  return json<FmeaDetail>(
    await api().fmea[":fmeaId"].$get({ param: { fmeaId } }),
  );
}

export async function updateFmea(fmeaId: string, body: UpdateFmeaInput) {
  return json<FmeaDetail>(
    await api().fmea[":fmeaId"].$patch({ param: { fmeaId }, json: body }),
  );
}

export async function deleteFmea(fmeaId: string) {
  await json<{ ok: true }>(
    await api().fmea[":fmeaId"].$delete({ param: { fmeaId } }),
  );
}

export async function addFmeaRow(fmeaId: string, body: CreateFmeaRowInput) {
  return json<FmeaDetail>(
    await api().fmea[":fmeaId"].rows.$post({ param: { fmeaId }, json: body }),
  );
}

export async function updateFmeaRow(
  fmeaId: string,
  rowId: string,
  body: UpdateFmeaRowInput,
) {
  return json<FmeaDetail>(
    await api().fmea[":fmeaId"].rows[":rowId"].$patch({
      param: { fmeaId, rowId },
      json: body,
    }),
  );
}

export async function deleteFmeaRow(fmeaId: string, rowId: string) {
  return json<FmeaDetail>(
    await api().fmea[":fmeaId"].rows[":rowId"].$delete({
      param: { fmeaId, rowId },
    }),
  );
}

import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { json } from "@/fetchers/lots/lots";

// Products at customers. Jobs, returns, shipments, the lot and the asset of
// a unit are empty for a reader who may not see those records. Every route
// answers 403 APP_DISABLED while the Service app is off.

const api = () => client.service[":workspaceId"].units;
type Api = ReturnType<typeof api>;
const one = () => api()[":unitId"];
type One = ReturnType<typeof one>;

export type UnitList = InferResponseType<Api["$get"], 200>;
export type UnitSummary = UnitList["units"][number];
export type UnitStatus = UnitSummary["status"];
export type UnitListQuery = Omit<
  InferRequestType<Api["$get"]>["query"],
  "limit" | "cursor"
>;
export type UnitWarrantyFilter = NonNullable<UnitListQuery["warranty"]>;
export type UnitDetail = InferResponseType<One["$get"], 200>;
export type UnitAction = UnitDetail["allowedActions"][number];
export type CreateUnitInput = InferRequestType<Api["$post"]>["json"];
export type UpdateUnitInput = InferRequestType<One["$patch"]>["json"];
export type MoveUnitInput = InferRequestType<One["move"]["$post"]>["json"];
export type UnitStatusInput = InferRequestType<One["status"]["$post"]>["json"];
export type UnitAssetInput = InferRequestType<One["asset"]["$post"]>["json"];
export type ImportUnitsInput = InferRequestType<Api["import"]["$post"]>["json"];
export type ImportUnitsReport = InferResponseType<Api["import"]["$post"], 200>;
export type UnitRef = { workspaceId: string; unitId: string };

export async function listUnits(
  workspaceId: string,
  query: UnitListQuery,
  cursor?: string,
) {
  return json<UnitList>(
    await api().$get({
      param: { workspaceId },
      query: { ...query, ...(cursor ? { cursor } : {}) },
    }),
  );
}

export async function getUnit(param: UnitRef) {
  return json<UnitDetail>(await one().$get({ param }));
}

export async function createUnit(workspaceId: string, input: CreateUnitInput) {
  return json<UnitDetail>(
    await api().$post({ param: { workspaceId }, json: input }),
  );
}

export async function importUnits(
  workspaceId: string,
  input: ImportUnitsInput,
) {
  return json<ImportUnitsReport>(
    await api().import.$post({ param: { workspaceId }, json: input }),
  );
}

export async function updateUnit(param: UnitRef, input: UpdateUnitInput) {
  return json<UnitDetail>(await one().$patch({ param, json: input }));
}

export async function moveUnit(param: UnitRef, input: MoveUnitInput) {
  return json<UnitDetail>(await one().move.$post({ param, json: input }));
}

export async function changeUnitStatus(param: UnitRef, input: UnitStatusInput) {
  return json<UnitDetail>(await one().status.$post({ param, json: input }));
}

export async function giveUnitAsset(param: UnitRef, input: UnitAssetInput) {
  return json<UnitDetail>(await one().asset.$post({ param, json: input }));
}

export async function dropUnitAsset(param: UnitRef) {
  return json<UnitDetail>(await one().asset.$delete({ param }));
}

export async function deleteUnit(param: UnitRef) {
  return json<{ id: string }>(await one().$delete({ param }));
}

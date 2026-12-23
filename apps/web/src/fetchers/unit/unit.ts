import type { UnitSystem } from "@margaya/apps";
import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// Units of measure and their conversions (platform service, any member reads).

type ListApi = (typeof client)["workspace"][":workspaceId"]["units"];
type ConversionsApi =
  (typeof client)["workspace"][":workspaceId"]["unit-conversions"];
type UnitApi = (typeof client)["unit"][":unitId"];
type ConversionApi = (typeof client)["unit-conversion"][":conversionId"];

export type UnitList = InferResponseType<ListApi["$get"], 200>;
export type Unit = UnitList["units"][number];
export type UnitConversion = UnitList["conversions"][number];
export type CreateUnitInput = InferRequestType<ListApi["$post"]>["json"];
export type UpdateUnitInput = InferRequestType<UnitApi["$patch"]>["json"];
export type CreateConversionInput = InferRequestType<
  ConversionsApi["$post"]
>["json"];

async function ok(response: Response) {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
}

export async function listUnits(workspaceId: string): Promise<UnitList> {
  const response = await client.workspace[":workspaceId"].units.$get({
    param: { workspaceId },
    query: {},
  });
  await ok(response);
  return (await response.json()) as UnitList;
}

export async function createUnit(workspaceId: string, json: CreateUnitInput) {
  const response = await client.workspace[":workspaceId"].units.$post({
    param: { workspaceId },
    json,
  });
  await ok(response);
  return (await response.json()) as Unit;
}

export async function setUnitSystem(workspaceId: string, system: UnitSystem) {
  const response = await client.workspace[":workspaceId"].units.system.$post({
    param: { workspaceId },
    json: { system },
  });
  await ok(response);
  return (await response.json()) as UnitList;
}

export async function updateUnit(unitId: string, json: UpdateUnitInput) {
  const response = await (client.unit[":unitId"] as UnitApi).$patch({
    param: { unitId },
    json,
  });
  await ok(response);
  return (await response.json()) as Unit;
}

export async function deleteUnit(unitId: string) {
  const response = await (client.unit[":unitId"] as UnitApi).$delete({
    param: { unitId },
  });
  await ok(response);
}

export async function createConversion(
  workspaceId: string,
  json: CreateConversionInput,
) {
  const response = await client.workspace[":workspaceId"][
    "unit-conversions"
  ].$post({ param: { workspaceId }, json });
  await ok(response);
  return (await response.json()) as UnitConversion;
}

export async function updateConversion(conversionId: string, factor: string) {
  const response = await (
    client["unit-conversion"][":conversionId"] as ConversionApi
  ).$patch({ param: { conversionId }, json: { factor } });
  await ok(response);
  return (await response.json()) as UnitConversion;
}

export async function deleteConversion(conversionId: string) {
  const response = await (
    client["unit-conversion"][":conversionId"] as ConversionApi
  ).$delete({ param: { conversionId } });
  await ok(response);
}

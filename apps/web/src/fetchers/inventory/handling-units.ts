import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// Handling units (boxes and pallets) of the Inventory app. Every route
// answers 403 APP_DISABLED while the app is off.

const api = () => client.inventory[":workspaceId"].units;
type Units = ReturnType<typeof api>;
type Unit = Units[":unitId"];

export type HandlingUnitList = InferResponseType<Units["$get"], 200>;
export type HandlingUnitSummary = HandlingUnitList["units"][number];
export type HandlingUnitQuery = InferRequestType<Units["$get"]>["query"];
export type HandlingUnit = InferResponseType<Unit["$get"], 200>;
export type HandlingUnitContent = HandlingUnit["contents"][number];
export type CreateHandlingUnitInput = InferRequestType<Units["$post"]>["json"];
export type PackHandlingUnitInput = InferRequestType<
  Unit["contents"]["$post"]
>["json"];
export type MoveHandlingUnitInput = InferRequestType<
  Unit["move"]["$post"]
>["json"];
export type HandlingUnitSettings = InferResponseType<
  Units["settings"]["$get"],
  200
>;

async function json<T>(response: Response): Promise<T> {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return (await response.json()) as T;
}

export async function listHandlingUnits(
  workspaceId: string,
  query: HandlingUnitQuery,
) {
  return json<HandlingUnitList>(
    await api().$get({ param: { workspaceId }, query }),
  );
}

export async function listUnitsForShipment(
  workspaceId: string,
  query: { siteId: string; limit: string; offset: string },
) {
  return json<HandlingUnitList>(
    await api()["for-shipment"].$get({
      param: { workspaceId },
      query,
    }),
  );
}

export async function getHandlingUnit(workspaceId: string, unitId: string) {
  return json<HandlingUnit>(
    await api()[":unitId"].$get({ param: { workspaceId, unitId } }),
  );
}

export async function createHandlingUnit(
  workspaceId: string,
  input: CreateHandlingUnitInput,
) {
  return json<HandlingUnit>(
    await api().$post({ param: { workspaceId }, json: input }),
  );
}

export async function updateHandlingUnit(
  workspaceId: string,
  unitId: string,
  input: { kind?: HandlingUnit["kind"]; note?: string | null },
) {
  return json<HandlingUnit>(
    await api()[":unitId"].$patch({
      param: { workspaceId, unitId },
      json: input,
    }),
  );
}

export async function deleteHandlingUnit(workspaceId: string, unitId: string) {
  const response = await api()[":unitId"].$delete({
    param: { workspaceId, unitId },
  });
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
}

export async function packHandlingUnit(
  workspaceId: string,
  unitId: string,
  input: PackHandlingUnitInput,
) {
  return json<HandlingUnit>(
    await api()[":unitId"].contents.$post({
      param: { workspaceId, unitId },
      json: input,
    }),
  );
}

export async function unpackHandlingUnit(
  workspaceId: string,
  unitId: string,
  contentId: string,
  quantity: string | null,
) {
  return json<HandlingUnit>(
    await api()[":unitId"].contents[":contentId"].unpack.$post({
      param: { workspaceId, unitId, contentId },
      json: { quantity },
    }),
  );
}

export async function setHandlingUnitStatus(
  workspaceId: string,
  unitId: string,
  status: "open" | "closed",
) {
  return json<HandlingUnit>(
    await api()[":unitId"].status.$post({
      param: { workspaceId, unitId },
      json: { status },
    }),
  );
}

export async function nestHandlingUnit(
  workspaceId: string,
  unitId: string,
  parentId: string | null,
) {
  return json<HandlingUnit>(
    await api()[":unitId"].parent.$post({
      param: { workspaceId, unitId },
      json: { parentId },
    }),
  );
}

export async function moveHandlingUnit(
  workspaceId: string,
  unitId: string,
  input: MoveHandlingUnitInput,
) {
  return json<{ documentId: string | null; number: string | null }>(
    await api()[":unitId"].move.$post({
      param: { workspaceId, unitId },
      json: input,
    }),
  );
}

export async function setHandlingUnitShipment(
  workspaceId: string,
  unitId: string,
  documentId: string | null,
) {
  return json<HandlingUnit>(
    await api()[":unitId"].shipment.$post({
      param: { workspaceId, unitId },
      json: { documentId },
    }),
  );
}

export async function getHandlingUnitSettings(workspaceId: string) {
  return json<HandlingUnitSettings>(
    await api().settings.$get({ param: { workspaceId } }),
  );
}

export async function updateHandlingUnitSettings(
  workspaceId: string,
  companyPrefix: string | null,
) {
  return json<HandlingUnitSettings>(
    await api().settings.$put({
      param: { workspaceId },
      json: { companyPrefix },
    }),
  );
}

import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// The material and the finished goods of one work order, and what released
// orders still need of an item. Quantities are decimal text; costs are never
// in these answers.

const api = () => client.production[":workspaceId"];
const order = () => api().orders[":orderId"];
type Order = ReturnType<typeof order>;
type Materials = Order["materials"];
type Material = Materials[":materialId"];
type Demand = ReturnType<typeof api>["demand"];

export type OrderMaterials = InferResponseType<Materials["$get"], 200>;
export type OrderMaterial = OrderMaterials["materials"][number];
export type OrderStockDocument = OrderMaterials["documents"][number];
export type OrderOutput = InferResponseType<Order["output"]["$get"], 200>;
export type OrderUnit = OrderOutput["units"][number];
export type AddMaterialInput = InferRequestType<Materials["$post"]>["json"];
export type UpdateMaterialInput = InferRequestType<Material["$patch"]>["json"];
export type IssueInput = InferRequestType<Materials["issue"]["$post"]>["json"];
export type ReturnInput = InferRequestType<
  Materials["return"]["$post"]
>["json"];
export type ReceiveOutputInput = InferRequestType<
  Order["output"]["receive"]["$post"]
>["json"];
export type PickingListInput = InferRequestType<
  Materials["picking-list"]["$post"]
>["json"];
export type MaterialMatch = InferResponseType<
  Materials["scan"]["$get"],
  200
>["matches"][number];
export type DemandRow = InferResponseType<Demand["$get"], 200>[number];
export type ItemDemand = InferResponseType<Demand[":itemId"]["$get"], 200>;

export type OrderRef = { workspaceId: string; orderId: string };

async function json<T>(response: {
  ok: boolean;
  status: number;
  text: () => Promise<string>;
  json: () => Promise<unknown>;
}): Promise<T> {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return (await response.json()) as T;
}

export async function getOrderMaterials(param: OrderRef) {
  return json<OrderMaterials>(await order().materials.$get({ param }));
}

export async function addOrderMaterial(
  param: OrderRef,
  input: AddMaterialInput,
) {
  return json<{ id: string }>(
    await order().materials.$post({ param, json: input }),
  );
}

export async function updateOrderMaterial(
  param: OrderRef,
  materialId: string,
  input: UpdateMaterialInput,
) {
  return json<{ id: string }>(
    await order().materials[":materialId"].$patch({
      param: { ...param, materialId },
      json: input,
    }),
  );
}

export async function removeOrderMaterial(param: OrderRef, materialId: string) {
  const response = await order().materials[":materialId"].$delete({
    param: { ...param, materialId },
  });
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
}

type Moved = InferResponseType<Materials["issue"]["$post"], 200>;

export async function issueMaterial(param: OrderRef, input: IssueInput) {
  return json<Moved>(
    await order().materials.issue.$post({ param, json: input }),
  );
}

export async function returnMaterial(param: OrderRef, input: ReturnInput) {
  return json<Moved>(
    await order().materials.return.$post({ param, json: input }),
  );
}

export async function scanOrderMaterial(
  param: OrderRef,
  query: { code: string; operationId?: string },
) {
  return json<{ matches: MaterialMatch[] }>(
    await order().materials.scan.$get({ param, query }),
  );
}

export async function createPickingList(
  param: OrderRef,
  input: PickingListInput,
) {
  return json<InferResponseType<Materials["picking-list"]["$post"], 201>>(
    await order().materials["picking-list"].$post({ param, json: input }),
  );
}

export async function getOrderOutput(param: OrderRef) {
  return json<OrderOutput>(await order().output.$get({ param }));
}

export async function receiveOrderOutput(
  param: OrderRef,
  input: ReceiveOutputInput,
) {
  return json<InferResponseType<Order["output"]["receive"]["$post"], 200>>(
    await order().output.receive.$post({ param, json: input }),
  );
}

export async function listDemand(
  workspaceId: string,
  itemIds: readonly string[],
) {
  return json<DemandRow[]>(
    await api().demand.$get({
      param: { workspaceId },
      query: { itemIds: itemIds.join(",") },
    }),
  );
}

export async function getItemDemand(workspaceId: string, itemId: string) {
  return json<ItemDemand>(
    await api().demand[":itemId"].$get({ param: { workspaceId, itemId } }),
  );
}

/** Takes back the caller's own issue of the last hour (a void of it). */
export async function undoOwnIssue(
  param: OrderRef,
  documentId: string,
  reason?: string | null,
) {
  return json<Moved>(
    await order().materials.issues[":documentId"].undo.$post({
      param: { ...param, documentId },
      json: { reason: reason ?? null },
    }),
  );
}

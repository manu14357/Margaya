import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// Spare parts on maintenance orders and plans (maintenance:read to see,
// maintenance:update to change; issuing and bringing back also need
// stock:move and the Inventory app). What open orders still need of an
// item is the item's maintenance reservation.

type Api = (typeof client)["maintenance"];
const api = (): Api => client.maintenance;
type OrderParts = Api["orders"][":id"]["parts"];
type OrderPart = OrderParts[":partId"];
type Reserved =
  Api["workspace"][":workspaceId"]["items"][":itemId"]["reserved"];

export type MaintenancePartList = InferResponseType<OrderParts["$get"], 200>;
export type MaintenancePart = MaintenancePartList["parts"][number];
export type AddMaintenancePartInput = InferRequestType<
  OrderParts["$post"]
>["json"];
export type UpdateMaintenancePartInput = InferRequestType<
  OrderPart["$patch"]
>["json"];
export type IssueMaintenancePartInput = InferRequestType<
  OrderPart["issue"]["$post"]
>["json"];
export type ReturnMaintenancePartInput = InferRequestType<
  OrderPart["return"]["$post"]
>["json"];
export type MaintenanceReservedParts = InferResponseType<Reserved["$get"], 200>;

/** Whose parts: an order's, or a plan's (copied onto each order it makes). */
export type PartOwner = { kind: "order" | "plan"; id: string };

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

export async function listMaintenanceParts(owner: PartOwner) {
  const param = { id: owner.id };
  return json<MaintenancePartList>(
    owner.kind === "order"
      ? await api().orders[":id"].parts.$get({ param })
      : await api().plans[":id"].parts.$get({ param }),
  );
}

export async function addMaintenancePart(
  owner: PartOwner,
  input: AddMaintenancePartInput,
) {
  const args = { param: { id: owner.id }, json: input };
  return json<MaintenancePartList>(
    owner.kind === "order"
      ? await api().orders[":id"].parts.$post(args)
      : await api().plans[":id"].parts.$post(args),
  );
}

export async function updateMaintenancePart(
  owner: PartOwner,
  partId: string,
  input: UpdateMaintenancePartInput,
) {
  const args = { param: { id: owner.id, partId }, json: input };
  return json<MaintenancePartList>(
    owner.kind === "order"
      ? await api().orders[":id"].parts[":partId"].$patch(args)
      : await api().plans[":id"].parts[":partId"].$patch(args),
  );
}

export async function removeMaintenancePart(owner: PartOwner, partId: string) {
  const args = { param: { id: owner.id, partId } };
  return json<MaintenancePartList>(
    owner.kind === "order"
      ? await api().orders[":id"].parts[":partId"].$delete(args)
      : await api().plans[":id"].parts[":partId"].$delete(args),
  );
}

export async function issueMaintenancePart(
  orderId: string,
  partId: string,
  input: IssueMaintenancePartInput,
) {
  return json<{ documentId: string; number: string }>(
    await api().orders[":id"].parts[":partId"].issue.$post({
      param: { id: orderId, partId },
      json: input,
    }),
  );
}

export async function returnMaintenancePart(
  orderId: string,
  partId: string,
  input: ReturnMaintenancePartInput,
) {
  return json<{ documentId: string; number: string }>(
    await api().orders[":id"].parts[":partId"].return.$post({
      param: { id: orderId, partId },
      json: input,
    }),
  );
}

export async function getMaintenanceReserved(
  workspaceId: string,
  itemId: string,
) {
  return json<MaintenanceReservedParts>(
    await api().workspace[":workspaceId"].items[":itemId"].reserved.$get({
      param: { workspaceId, itemId },
    }),
  );
}

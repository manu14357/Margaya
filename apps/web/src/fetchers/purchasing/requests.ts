import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { json } from "./suppliers";

// Purchase requests (tasks of one project) and the Purchasing settings.

const requests = () => client.purchasing[":workspaceId"].requests;
const settings = () => client.purchasing[":workspaceId"].settings;
type Requests = ReturnType<typeof requests>;
type Settings = ReturnType<typeof settings>;

export type PurchasingSettings = InferResponseType<Settings["$get"], 200>;
export type UpdatePurchasingSettingsInput = InferRequestType<
  Settings["$patch"]
>["json"];
export type PurchaseRequestList = InferResponseType<Requests["$get"], 200>;
export type PurchaseRequest = PurchaseRequestList["requests"][number];
export type PurchaseRequestQuery = {
  q?: string;
  status?: "open" | "ordered" | "closed" | "all";
  offset: number;
};
export type PurchaseRequestDetail = InferResponseType<
  Requests[":taskId"]["$get"],
  200
>;
export type CreatePurchaseRequestInput = InferRequestType<
  Requests["$post"]
>["json"];
export type OrderFromRequestInput = InferRequestType<
  Requests[":taskId"]["purchase-order"]["$post"]
>["json"];

export const REQUESTS_PAGE = 50;

export async function getPurchasingSettings(workspaceId: string) {
  return json<PurchasingSettings>(
    await settings().$get({ param: { workspaceId } }),
  );
}

export async function updatePurchasingSettings(
  workspaceId: string,
  input: UpdatePurchasingSettingsInput,
) {
  return json<PurchasingSettings>(
    await settings().$patch({ param: { workspaceId }, json: input }),
  );
}

export async function listPurchaseRequests(
  workspaceId: string,
  { q, status, offset }: PurchaseRequestQuery,
) {
  return json<PurchaseRequestList>(
    await requests().$get({
      param: { workspaceId },
      query: {
        ...(q ? { q } : {}),
        ...(status ? { status } : {}),
        limit: String(REQUESTS_PAGE),
        offset: String(offset),
      },
    }),
  );
}

export async function getPurchaseRequest(workspaceId: string, taskId: string) {
  return json<PurchaseRequestDetail>(
    await requests()[":taskId"].$get({ param: { workspaceId, taskId } }),
  );
}

export async function createPurchaseRequest(
  workspaceId: string,
  input: CreatePurchaseRequestInput,
) {
  return json<PurchaseRequest>(
    await requests().$post({ param: { workspaceId }, json: input }),
  );
}

/** Creates the request project from the Procurement template. */
export async function setUpPurchaseRequests(workspaceId: string) {
  return json<{ id: string; name: string; created: boolean }>(
    await requests().setup.$post({ param: { workspaceId } }),
  );
}

export async function createOrderFromRequest(
  workspaceId: string,
  taskId: string,
  input: OrderFromRequestInput,
) {
  return json<{ id: string; number: string }>(
    await requests()[":taskId"]["purchase-order"].$post({
      param: { workspaceId, taskId },
      json: input,
    }),
  );
}

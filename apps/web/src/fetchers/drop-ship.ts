import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// Drop shipments: a sales line the supplier ships straight to the customer.
// "Ship from supplier" (sales side) drafts the purchase order; "Record drop
// shipment" (purchasing side) books its receipt and the sales shipment
// together. Both need Sales and Purchasing on.

const salesOrder = () => client.sales[":workspaceId"].orders[":orderId"];
const purchaseOrder = () =>
  client.purchasing[":workspaceId"].orders[":orderId"];
type SalesOrderApi = ReturnType<typeof salesOrder>;
type PurchaseOrderApi = ReturnType<typeof purchaseOrder>;

export type SalesOrderDropShips = InferResponseType<
  SalesOrderApi["drop-ships"]["$get"],
  200
>;
export type PurchaseOrderDropShips = InferResponseType<
  PurchaseOrderApi["drop-ships"]["$get"],
  200
>;
export type CreateDropShipInput = InferRequestType<
  SalesOrderApi["drop-ship"]["$post"]
>["json"];
export type ReceiveDropShipInput = InferRequestType<
  PurchaseOrderApi["drop-ship"]["receive"]["$post"]
>["json"];
export type DropShipReceived = InferResponseType<
  PurchaseOrderApi["drop-ship"]["receive"]["$post"],
  200
>;

type Ref = { workspaceId: string; orderId: string };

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

export async function listSalesOrderDropShips(param: Ref) {
  return json<SalesOrderDropShips>(
    await salesOrder()["drop-ships"].$get({ param }),
  );
}

export async function createDropShip(param: Ref, input: CreateDropShipInput) {
  return json<{ purchaseOrderId: string; number: string }>(
    await salesOrder()["drop-ship"].$post({ param, json: input }),
  );
}

export async function listPurchaseOrderDropShips(param: Ref) {
  return json<PurchaseOrderDropShips>(
    await purchaseOrder()["drop-ships"].$get({ param }),
  );
}

export async function receiveDropShip(param: Ref, input: ReceiveDropShipInput) {
  return json<DropShipReceived>(
    await purchaseOrder()["drop-ship"].receive.$post({ param, json: input }),
  );
}

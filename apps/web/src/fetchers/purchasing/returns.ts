import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { json } from "./suppliers";

// Supplier returns: goods sent back to a supplier. The one amount, the
// restocking fee, is null without price rights.

const purchasing = () => client.purchasing[":workspaceId"];
const api = () => purchasing().returns;
const one = () => api()[":returnId"];
type Api = ReturnType<typeof api>;
type One = ReturnType<typeof one>;

export type SupplierReturnList = InferResponseType<Api["$get"], 200>;
export type SupplierReturnSummary = SupplierReturnList["returns"][number];
export type SupplierReturnQuery = InferRequestType<Api["$get"]>["query"];
export type SupplierReturn = InferResponseType<One["$get"], 200>;
export type SupplierReturnStatus = SupplierReturn["status"];
export type CreateSupplierReturnInput = InferRequestType<Api["$post"]>["json"];
export type UpdateSupplierReturnInput = InferRequestType<One["$patch"]>["json"];
export type SupplierReturnLineInput =
  CreateSupplierReturnInput["lines"][number];
export type ReturnableLines = InferResponseType<
  ReturnType<typeof purchasing>["orders"][":orderId"]["returnable"]["$get"],
  200
>;
export type ReturnableLine = ReturnableLines["lines"][number];

export async function listSupplierReturns(
  workspaceId: string,
  query: SupplierReturnQuery,
) {
  return json<SupplierReturnList>(
    await api().$get({ param: { workspaceId }, query }),
  );
}

export async function listReturnableLines(
  workspaceId: string,
  orderId: string,
) {
  return json<ReturnableLines>(
    await purchasing().orders[":orderId"].returnable.$get({
      param: { workspaceId, orderId },
    }),
  );
}

export async function getSupplierReturn(workspaceId: string, returnId: string) {
  return json<SupplierReturn>(
    await one().$get({ param: { workspaceId, returnId } }),
  );
}

export async function createSupplierReturn(
  workspaceId: string,
  input: CreateSupplierReturnInput,
) {
  return json<SupplierReturn>(
    await api().$post({ param: { workspaceId }, json: input }),
  );
}

export async function updateSupplierReturn(
  workspaceId: string,
  returnId: string,
  input: UpdateSupplierReturnInput,
) {
  return json<SupplierReturn>(
    await one().$patch({ param: { workspaceId, returnId }, json: input }),
  );
}

export async function setSupplierReturnLines(
  workspaceId: string,
  returnId: string,
  lines: SupplierReturnLineInput[],
) {
  return json<SupplierReturn>(
    await one().lines.$put({
      param: { workspaceId, returnId },
      json: { lines },
    }),
  );
}

export async function shipSupplierReturn(
  workspaceId: string,
  returnId: string,
  acknowledgedWarnings: string[],
) {
  return json<{ documentId: string; number: string }>(
    await one().ship.$post({
      param: { workspaceId, returnId },
      json: { acknowledgedWarnings },
    }),
  );
}

export async function cancelSupplierReturn(
  workspaceId: string,
  returnId: string,
) {
  return json<SupplierReturn>(
    await one().cancel.$post({ param: { workspaceId, returnId } }),
  );
}

export async function reopenSupplierReturn(
  workspaceId: string,
  returnId: string,
) {
  return json<SupplierReturn>(
    await one().reopen.$post({ param: { workspaceId, returnId } }),
  );
}

/** A draft order that buys a shipped return's goods again. */
export async function orderSupplierReturnReplacement(
  workspaceId: string,
  returnId: string,
) {
  return json<{ id: string; number: string }>(
    await one().replacement.$post({ param: { workspaceId, returnId } }),
  );
}

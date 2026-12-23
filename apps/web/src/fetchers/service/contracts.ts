import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { json } from "@/fetchers/lots/lots";
import { HttpError } from "@/lib/http-error";

// Service contracts: a customer's cover for a time, with the visits and
// hours it includes. The rate is null without sales_price:read. Every route
// answers 403 APP_DISABLED while the Service app is off.

const api = () => client.service[":workspaceId"].contracts;
type Api = ReturnType<typeof api>;
const one = () => api()[":contractId"];
type One = ReturnType<typeof one>;

export type ContractList = InferResponseType<Api["$get"], 200>;
export type ContractSummary = ContractList["contracts"][number];
export type ContractQuery = InferRequestType<Api["$get"]>["query"];
export type ContractState = NonNullable<ContractQuery["state"]>;
export type ContractDetail = InferResponseType<One["$get"], 200>;
export type ContractAction = ContractDetail["allowedActions"][number];
export type CreateContractInput = InferRequestType<Api["$post"]>["json"];
export type UpdateContractInput = InferRequestType<One["$patch"]>["json"];
export type RenewContractInput = InferRequestType<
  One["renew"]["$post"]
>["json"];
export type CancelContractInput = InferRequestType<
  One["cancel"]["$post"]
>["json"];
export type ContractRef = { workspaceId: string; contractId: string };

export async function listContracts(workspaceId: string, query: ContractQuery) {
  return json<ContractList>(
    await api().$get({ param: { workspaceId }, query }),
  );
}

export async function getContract(param: ContractRef) {
  return json<ContractDetail>(await one().$get({ param }));
}

export async function createContract(
  workspaceId: string,
  input: CreateContractInput,
) {
  return json<ContractDetail>(
    await api().$post({ param: { workspaceId }, json: input }),
  );
}

export async function updateContract(
  param: ContractRef,
  input: UpdateContractInput,
) {
  return json<ContractDetail>(await one().$patch({ param, json: input }));
}

export async function renewContract(
  param: ContractRef,
  input: RenewContractInput,
) {
  return json<ContractDetail>(await one().renew.$post({ param, json: input }));
}

export async function cancelContract(
  param: ContractRef,
  input: CancelContractInput,
) {
  return json<ContractDetail>(await one().cancel.$post({ param, json: input }));
}

export async function restartContract(param: ContractRef) {
  return json<ContractDetail>(await one().restart.$post({ param }));
}

export type ContractInvoice = InferResponseType<One["invoice"]["$post"], 200>;

/** Drafts the invoice of the fee's next period now. */
export async function invoiceContract(param: ContractRef) {
  return json<ContractInvoice>(
    await one().invoice.$post({
      param,
      json: { idempotencyKey: `contract-invoice-${crypto.randomUUID()}` },
    }),
  );
}

export async function deleteContract(param: ContractRef) {
  const response = await one().$delete({ param });
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
}

import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { json } from "@/fetchers/purchasing/suppliers";

// Tax codes: every member reads them; workspace:manage_settings
// changes them. A rate is a published number, not a price.

const codes = () => client.finance.workspace[":workspaceId"]["tax-codes"];
const one = () => codes()[":taxCodeId"];

export type TaxCodeRow = InferResponseType<
  ReturnType<typeof codes>["$get"],
  200
>[number];
export type CreateTaxCodeInput = InferRequestType<
  ReturnType<typeof codes>["$post"]
>["json"];
export type UpdateTaxCodeInput = InferRequestType<
  ReturnType<typeof one>["$patch"]
>["json"];
export type TaxSide = "sales" | "purchase";

export async function listTaxCodes(workspaceId: string) {
  return json<TaxCodeRow[]>(await codes().$get({ param: { workspaceId } }));
}

export async function createTaxCode(
  workspaceId: string,
  input: CreateTaxCodeInput,
) {
  return json<TaxCodeRow>(
    await codes().$post({ param: { workspaceId }, json: input }),
  );
}

export async function updateTaxCode(
  workspaceId: string,
  taxCodeId: string,
  input: UpdateTaxCodeInput,
) {
  return json<TaxCodeRow>(
    await one().$patch({ param: { workspaceId, taxCodeId }, json: input }),
  );
}

export async function deleteTaxCode(workspaceId: string, taxCodeId: string) {
  return json<{ id: string }>(
    await one().$delete({ param: { workspaceId, taxCodeId } }),
  );
}

/** The codes a line of this side may take: active, for this side or both. */
export function usableTaxCodes(
  rows: readonly TaxCodeRow[] | undefined,
  side: TaxSide,
) {
  return (rows ?? []).filter(
    (row) => row.active && (row.appliesTo === "both" || row.appliesTo === side),
  );
}

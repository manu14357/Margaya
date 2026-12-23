import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { json } from "@/fetchers/purchasing/suppliers";

// Stock valuation: what stock was worth on a day, by item
// and site, under the costing method. Amounts are decimal strings in the
// company currency.

const valuation = () => client.finance.workspace[":workspaceId"].valuation;

export type StockValuation = InferResponseType<
  ReturnType<typeof valuation>["$get"],
  200
>;
export type StockValuationRow = StockValuation["rows"][number];
export type StockValuationQuery = InferRequestType<
  ReturnType<typeof valuation>["$get"]
>["query"];

export async function getStockValuation(
  workspaceId: string,
  query: StockValuationQuery,
) {
  return json<StockValuation>(
    await valuation().$get({ param: { workspaceId }, query }),
  );
}

import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import type { RecordImportReport } from "@/components/record-import/record-import-dialog";
import { json } from "./customers";

// Price lists and sale prices. Every route here asks for sales_price:read,
// so a price is never null: without the right there is no answer at all.

const api = () => client.customers[":workspaceId"];
type Api = ReturnType<typeof api>;
type Lists = Api["price-lists"];
const one = () => api()["price-lists"][":priceListId"];
type One = ReturnType<typeof one>;

export type PriceLists = InferResponseType<Lists["$get"], 200>;
export type PriceListSummary = PriceLists["priceLists"][number];
export type PriceList = InferResponseType<One["$get"], 200>;
export type CreatePriceListInput = InferRequestType<Lists["$post"]>["json"];
export type UpdatePriceListInput = InferRequestType<One["$patch"]>["json"];
export type PriceListItems = InferResponseType<One["items"]["$get"], 200>;
export type PriceListItem = PriceListItems["items"][number];
export type PriceBreak = PriceListItem["breaks"][number];
export type ItemPrices = InferResponseType<
  Api["item-prices"][":itemId"]["$get"],
  200
>;
export type SetSalePriceInput = InferRequestType<
  Api["item-prices"][":itemId"]["$put"]
>["json"];
export type CustomerPrice = InferResponseType<
  Api["customers"][":customerId"]["price"]["$get"],
  200
>;

export async function listPriceLists(workspaceId: string) {
  return json<PriceLists>(
    await api()["price-lists"].$get({ param: { workspaceId } }),
  );
}

type Ref = { workspaceId: string; priceListId: string };

export async function getPriceList(ref: Ref) {
  return json<PriceList>(await one().$get({ param: ref }));
}

export async function createPriceList(
  workspaceId: string,
  input: CreatePriceListInput,
) {
  return json<PriceList>(
    await api()["price-lists"].$post({ param: { workspaceId }, json: input }),
  );
}

export async function updatePriceList(ref: Ref, input: UpdatePriceListInput) {
  return json<PriceList>(await one().$patch({ param: ref, json: input }));
}

export async function deletePriceList(ref: Ref) {
  return json<{ id: string }>(await one().$delete({ param: ref }));
}

export const PRICES_PAGE = 50;

export async function listPrices(
  ref: Ref,
  query: { q?: string; offset: number },
) {
  return json<PriceListItems>(
    await one().items.$get({
      param: ref,
      query: {
        ...(query.q ? { q: query.q } : {}),
        limit: String(PRICES_PAGE),
        offset: String(query.offset),
      },
    }),
  );
}

/** Replaces the item's prices in this list; an empty list removes them. */
export async function setPrices(
  ref: Ref & { itemId: string },
  breaks: PriceBreak[],
) {
  return json<{ itemId: string; breaks: PriceBreak[] }>(
    await one().items[":itemId"].$put({ param: ref, json: { breaks } }),
  );
}

/** Checks (dryRun) or imports a CSV of prices into the list. */
export async function importPrices(
  ref: Ref,
  input: { csv: string; dryRun: boolean },
) {
  return json<RecordImportReport>(
    await one().import.$post({ param: ref, json: input }),
  );
}

/** The item's price in every price list. */
export async function getItemPrices(workspaceId: string, itemId: string) {
  return json<ItemPrices>(
    await api()["item-prices"][":itemId"].$get({
      param: { workspaceId, itemId },
    }),
  );
}

/** The item's sale price: its place in the standard price list. */
export async function setSalePrice(
  workspaceId: string,
  itemId: string,
  input: SetSalePriceInput,
) {
  return json<ItemPrices>(
    await api()["item-prices"][":itemId"].$put({
      param: { workspaceId, itemId },
      json: input,
    }),
  );
}

/** What a customer pays per unit for a quantity of an item. */
export async function getCustomerPrice(
  ref: { workspaceId: string; customerId: string },
  query: { itemId: string; quantity: string; currency?: string },
) {
  return json<CustomerPrice>(
    await api().customers[":customerId"].price.$get({ param: ref, query }),
  );
}

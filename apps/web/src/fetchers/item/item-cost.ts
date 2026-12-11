import { client } from "@margaya/libs";
import type { InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

const api = () => client.items.item[":itemId"].cost;
export type ItemCost = InferResponseType<ReturnType<typeof api>["$get"], 200>;

async function json(response: Response): Promise<ItemCost> {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return (await response.json()) as ItemCost;
}

export const getItemCost = async (itemId: string) =>
  json(await api().$get({ param: { itemId } }));

export const setItemCost = async (
  itemId: string,
  input: { unitCost: string; locked: boolean },
) => json(await api().$put({ param: { itemId }, json: input }));

export const clearItemCost = async (itemId: string) =>
  json(await api().$delete({ param: { itemId } }));

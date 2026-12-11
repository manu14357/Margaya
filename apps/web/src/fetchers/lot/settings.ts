import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// Lot settings of the workspace and of one item, and the lots a form offers.
// Every route answers 403 APP_DISABLED while the Lots app is off.

const api = () => client.lots[":workspaceId"];
type Api = ReturnType<typeof api>;
type Item = Api["items"][":itemId"];

export type LotSettings = InferResponseType<Api["settings"]["$get"], 200>;
export type UpdateLotSettingsInput = InferRequestType<
  Api["settings"]["$patch"]
>["json"];
export type ItemLotSettings = InferResponseType<Item["settings"]["$get"], 200>;
export type UpdateItemLotSettingsInput = InferRequestType<
  Item["settings"]["$patch"]
>["json"];
export type SaveLotPropertiesInput = InferRequestType<
  Item["properties"]["$put"]
>["json"];
export type ItemLots = InferResponseType<Item["lots"]["$get"], 200>;
export type ItemLotOption = ItemLots["lots"][number];
export type ItemLotsQuery = InferRequestType<Item["lots"]["$get"]>["query"];

async function json<T>(response: Response): Promise<T> {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return (await response.json()) as T;
}

export async function getLotSettings(workspaceId: string) {
  return json<LotSettings>(
    await api().settings.$get({ param: { workspaceId } }),
  );
}

export async function updateLotSettings(
  workspaceId: string,
  input: UpdateLotSettingsInput,
) {
  return json<LotSettings>(
    await api().settings.$patch({ param: { workspaceId }, json: input }),
  );
}

export async function getItemLotSettings(workspaceId: string, itemId: string) {
  return json<ItemLotSettings>(
    await api().items[":itemId"].settings.$get({
      param: { workspaceId, itemId },
    }),
  );
}

export async function updateItemLotSettings(
  workspaceId: string,
  itemId: string,
  input: UpdateItemLotSettingsInput,
) {
  return json<ItemLotSettings>(
    await api().items[":itemId"].settings.$patch({
      param: { workspaceId, itemId },
      json: input,
    }),
  );
}

export async function saveLotProperties(
  workspaceId: string,
  itemId: string,
  input: SaveLotPropertiesInput,
) {
  return json<ItemLotSettings>(
    await api().items[":itemId"].properties.$put({
      param: { workspaceId, itemId },
      json: input,
    }),
  );
}

export async function listItemLots(
  workspaceId: string,
  itemId: string,
  query: ItemLotsQuery,
) {
  return json<ItemLots>(
    await api().items[":itemId"].lots.$get({
      param: { workspaceId, itemId },
      query,
    }),
  );
}

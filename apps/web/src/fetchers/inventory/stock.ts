import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// Stock levels, movements, stock locations, planning and kanban cards of the
// Inventory app. Every route answers 403 APP_DISABLED while the app is off.

const api = () => client.inventory[":workspaceId"];
type Api = ReturnType<typeof api>;
type Stock = Api["stock"];
type Locations = Api["locations"];

export type StockItemOption = InferResponseType<
  Stock["item-options"]["$get"],
  200
>["items"][number];
export type StockBinOption = InferResponseType<
  Stock["bin-options"]["$get"],
  200
>["bins"][number];
export type ItemOptionsQuery = InferRequestType<
  Stock["item-options"]["$get"]
>["query"];
export type BinOptionsQuery = InferRequestType<
  Stock["bin-options"]["$get"]
>["query"];

export type LocationList = InferResponseType<Locations["$get"], 200>;
export type LocationRow = LocationList["locations"][number];
export type LocationQuery = InferRequestType<Locations["$get"]>["query"];
export type LocationDetail = InferResponseType<
  Locations[":binId"]["$get"],
  200
>;
export type LocationContents = InferResponseType<
  Locations[":binId"]["stock"]["$get"],
  200
>;
export type CreateLocationInput = InferRequestType<Locations["$post"]>["json"];
export type UpdateLocationInput = InferRequestType<
  Locations[":binId"]["$patch"]
>["json"];
export type AdoptableLocations = InferResponseType<
  Locations["adoptable"]["$get"],
  200
>;
export type AdoptInput = InferRequestType<Locations["adopt"]["$post"]>["json"];

async function json<T>(response: Response): Promise<T> {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return (await response.json()) as T;
}

// --- pickers ----------------------------------------------------------------

export async function listItemOptions(
  workspaceId: string,
  query: ItemOptionsQuery,
) {
  return json<{ items: StockItemOption[] }>(
    await api().stock["item-options"].$get({ param: { workspaceId }, query }),
  );
}

export async function listBinOptions(
  workspaceId: string,
  query: BinOptionsQuery,
) {
  return json<{ bins: StockBinOption[] }>(
    await api().stock["bin-options"].$get({ param: { workspaceId }, query }),
  );
}

// --- stock locations ----------------------------------------------------------

export async function listLocations(workspaceId: string, query: LocationQuery) {
  return json<LocationList>(
    await api().locations.$get({ param: { workspaceId }, query }),
  );
}

export async function getLocation(workspaceId: string, binId: string) {
  return json<LocationDetail>(
    await api().locations[":binId"].$get({ param: { workspaceId, binId } }),
  );
}

export async function getLocationContents(
  workspaceId: string,
  binId: string,
  cursor?: string,
) {
  return json<LocationContents>(
    await api().locations[":binId"].stock.$get({
      param: { workspaceId, binId },
      query: cursor ? { cursor } : {},
    }),
  );
}

export async function createLocation(
  workspaceId: string,
  input: CreateLocationInput,
) {
  return json<LocationDetail>(
    await api().locations.$post({ param: { workspaceId }, json: input }),
  );
}

export async function updateLocation(
  workspaceId: string,
  binId: string,
  input: UpdateLocationInput,
) {
  return json<LocationDetail>(
    await api().locations[":binId"].$patch({
      param: { workspaceId, binId },
      json: input,
    }),
  );
}

export async function deleteLocation(
  workspaceId: string,
  binId: string,
  keepInRegister: boolean,
) {
  return json<{ id: string }>(
    await api().locations[":binId"].$delete({
      param: { workspaceId, binId },
      query: { keepInRegister: keepInRegister ? "true" : "false" },
    }),
  );
}

export async function listAdoptableLocations(workspaceId: string, q: string) {
  return json<AdoptableLocations>(
    await api().locations.adoptable.$get({
      param: { workspaceId },
      query: q ? { q } : {},
    }),
  );
}

export async function adoptLocations(workspaceId: string, input: AdoptInput) {
  return json<{ added: number }>(
    await api().locations.adopt.$post({ param: { workspaceId }, json: input }),
  );
}

// --- stock ------------------------------------------------------------------

export type StockList = InferResponseType<Stock["$get"], 200>;
export type StockRow = StockList["items"][number];
export type StockQuery = InferRequestType<Stock["$get"]>["query"];
export type ItemStock = InferResponseType<
  Stock["items"][":itemId"]["$get"],
  200
>;
export type ItemStockSite = ItemStock["sites"][number];
export type StockSettings = NonNullable<ItemStockSite["settings"]>;
export type StockSettingsInput = InferRequestType<
  Stock["items"][":itemId"]["sites"][":siteId"]["$patch"]
>["json"];
export type MovementList = InferResponseType<Stock["movements"]["$get"], 200>;
export type Movement = MovementList["movements"][number];
export type MovementQuery = InferRequestType<
  Stock["movements"]["$get"]
>["query"];
export type MovementKind = NonNullable<MovementQuery["kind"]>;
export type OpeningImportInput = InferRequestType<
  Stock["opening-import"]["$post"]
>["json"];
export type OpeningImportReport = InferResponseType<
  Stock["opening-import"]["$post"],
  200
>;

export async function listStock(workspaceId: string, query: StockQuery) {
  return json<StockList>(
    await api().stock.$get({ param: { workspaceId }, query }),
  );
}

export async function getItemStock(workspaceId: string, itemId: string) {
  return json<ItemStock>(
    await api().stock.items[":itemId"].$get({ param: { workspaceId, itemId } }),
  );
}

// --- supply and demand --------------------------------------------------------

export type StockSupplyList = InferResponseType<Stock["supply"]["$get"], 200>;
export type StockSupply = StockSupplyList["items"][number];
export type ItemStockSupply = InferResponseType<
  Stock["items"][":itemId"]["supply"]["$get"],
  200
>;

/** At most 250 items a call; the hook splits longer lists. */
export const SUPPLY_BATCH = 250;

export async function listStockSupply(
  workspaceId: string,
  itemIds: readonly string[],
  siteId?: string,
) {
  return json<StockSupplyList>(
    await api().stock.supply.$get({
      param: { workspaceId },
      query: { itemIds: itemIds.join(","), ...(siteId ? { siteId } : {}) },
    }),
  );
}

export async function getItemStockSupply(
  workspaceId: string,
  itemId: string,
  siteId?: string,
) {
  return json<ItemStockSupply>(
    await api().stock.items[":itemId"].supply.$get({
      param: { workspaceId, itemId },
      query: siteId ? { siteId } : {},
    }),
  );
}

export async function updateStockSettings(
  workspaceId: string,
  itemId: string,
  siteId: string,
  input: StockSettingsInput,
) {
  return json<ItemStock>(
    await api().stock.items[":itemId"].sites[":siteId"].$patch({
      param: { workspaceId, itemId, siteId },
      json: input,
    }),
  );
}

export async function listMovements(workspaceId: string, query: MovementQuery) {
  return json<MovementList>(
    await api().stock.movements.$get({ param: { workspaceId }, query }),
  );
}

export async function exportMovements(
  workspaceId: string,
  query: Omit<MovementQuery, "cursor" | "limit">,
) {
  const response = await api().stock["movements.csv"].$get({
    param: { workspaceId },
    query,
  });
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return {
    blob: await response.blob(),
    truncated: response.headers.get("X-Margaya-Truncated") === "true",
  };
}

export async function importOpeningStock(
  workspaceId: string,
  input: OpeningImportInput,
) {
  return json<OpeningImportReport>(
    await api().stock["opening-import"].$post({
      param: { workspaceId },
      json: input,
    }),
  );
}

// --- kanban -----------------------------------------------------------------

type Kanban = Api["kanban"];
export type KanbanList = InferResponseType<Kanban["$get"], 200>;
export type KanbanCard = KanbanList["cards"][number];
export type KanbanQuery = InferRequestType<Kanban["$get"]>["query"];
export type CreateKanbanInput = InferRequestType<Kanban["$post"]>["json"];
export type UpdateKanbanInput = InferRequestType<
  Kanban[":kanbanId"]["$patch"]
>["json"];
export type KanbanScan = InferResponseType<
  Kanban[":kanbanId"]["scan"]["$post"],
  200
>;

export async function listKanban(workspaceId: string, query: KanbanQuery) {
  return json<KanbanList>(
    await api().kanban.$get({ param: { workspaceId }, query }),
  );
}

export async function getKanban(workspaceId: string, kanbanId: string) {
  return json<KanbanCard>(
    await api().kanban[":kanbanId"].$get({ param: { workspaceId, kanbanId } }),
  );
}

export async function createKanban(
  workspaceId: string,
  input: CreateKanbanInput,
) {
  return json<KanbanCard>(
    await api().kanban.$post({ param: { workspaceId }, json: input }),
  );
}

export async function updateKanban(
  workspaceId: string,
  kanbanId: string,
  input: UpdateKanbanInput,
) {
  return json<KanbanCard>(
    await api().kanban[":kanbanId"].$patch({
      param: { workspaceId, kanbanId },
      json: input,
    }),
  );
}

export async function deleteKanban(workspaceId: string, kanbanId: string) {
  return json<{ id: string }>(
    await api().kanban[":kanbanId"].$delete({
      param: { workspaceId, kanbanId },
    }),
  );
}

export async function requestRefill(
  workspaceId: string,
  kanbanId: string,
  idempotencyKey: string,
) {
  return json<KanbanScan>(
    await api().kanban[":kanbanId"].scan.$post({
      param: { workspaceId, kanbanId },
      json: { idempotencyKey },
    }),
  );
}

// --- Storage types ------------------------------------------------------------

type StorageTypes = Api["storage-types"];
export type StorageTypeList = InferResponseType<StorageTypes["$get"], 200>;
export type StorageType = StorageTypeList["storageTypes"][number];

export async function listStorageTypes(workspaceId: string) {
  return json<StorageTypeList>(
    await api()["storage-types"].$get({ param: { workspaceId } }),
  );
}

export async function createStorageType(workspaceId: string, name: string) {
  return json<StorageTypeList>(
    await api()["storage-types"].$post({
      param: { workspaceId },
      json: { name },
    }),
  );
}

export async function renameStorageType(
  workspaceId: string,
  typeId: string,
  name: string,
) {
  return json<StorageTypeList>(
    await api()["storage-types"][":typeId"].$patch({
      param: { workspaceId, typeId },
      json: { name },
    }),
  );
}

export async function deleteStorageType(workspaceId: string, typeId: string) {
  return json<StorageTypeList>(
    await api()["storage-types"][":typeId"].$delete({
      param: { workspaceId, typeId },
    }),
  );
}

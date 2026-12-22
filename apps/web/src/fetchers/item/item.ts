import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// The Items app (item:*, item_settings:manage): the item master, revisions,
// categories, settings, supersession and the items linked to tasks. Every
// route answers 403 APP_DISABLED while the app is off. No route returns a
// cost or a price.

type Api = (typeof client)["items"];
// Read on use, so modules that mock @margaya/libs can still import this file.
const api = (): Api => client.items;
type Ws = Api["workspace"][":workspaceId"];
type ItemRoute = Api["item"][":itemId"];
type CategoryRoute = Api["category"][":categoryId"];
type TaskRoute = Api["task"][":taskId"];

export type ItemList = InferResponseType<Ws["$get"], 200>;
export type ItemSummary = ItemList["items"][number];
export type ItemListQuery = InferRequestType<Ws["$get"]>["query"];
export type ItemDetail = InferResponseType<ItemRoute["$get"], 200>;
export type ItemRevision = ItemDetail["revisions"][number];
export type ItemKind = ItemSummary["kind"];
export type ItemSupply = ItemSummary["supply"];
export type ItemTracking = ItemSummary["tracking"];
export type ItemRevisionStatus = ItemSummary["revisionStatus"];
export type ItemAction = ItemDetail["allowedActions"][number];
export type CreateItemInput = InferRequestType<Ws["$post"]>["json"];
export type UpdateItemInput = InferRequestType<ItemRoute["$patch"]>["json"];
export type BulkUpdateItemsInput = InferRequestType<
  Ws["bulk-update"]["$post"]
>["json"];
export type ImportItemsReport = InferResponseType<Ws["import"]["$post"], 200>;
export type CreatedRevision = InferResponseType<
  ItemRoute["revisions"]["$post"],
  200
>;
export type UseInBomsResult = InferResponseType<
  ItemRoute["use-in-boms"]["$post"],
  200
>;
export type CategoryList = InferResponseType<Ws["categories"]["$get"], 200>;
export type ItemCategory = CategoryList["categories"][number];
export type CreateCategoryInput = InferRequestType<
  Ws["categories"]["$post"]
>["json"];
export type UpdateCategoryInput = InferRequestType<
  CategoryRoute["$patch"]
>["json"];
export type ItemSettings = InferResponseType<Ws["settings"]["$get"], 200>;
export type UpdateItemSettingsInput = InferRequestType<
  Ws["settings"]["$patch"]
>["json"];
export type ItemSupersession = InferResponseType<
  ItemRoute["supersession"]["$get"],
  200
>;
export type SetSupersessionInput = InferRequestType<
  ItemRoute["supersession"]["$put"]
>["json"];
export type SupersessionMode = SetSupersessionInput["mode"];
export type ItemTasks = InferResponseType<ItemRoute["tasks"]["$get"], 200>;
export type TaskItems = InferResponseType<TaskRoute["$get"], 200>;
export type TaskItem = TaskItems["items"][number];
export type TaskItemRole = TaskItem["role"];
export type SetTaskItemsInput = InferRequestType<TaskRoute["$put"]>["json"];

async function json<T>(response: Response): Promise<T> {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return (await response.json()) as T;
}

// --- items ----------------------------------------------------------------

export async function listItems(workspaceId: string, query: ItemListQuery) {
  return json<ItemList>(
    await api().workspace[":workspaceId"].$get({
      param: { workspaceId },
      query,
    }),
  );
}

export async function createItem(workspaceId: string, body: CreateItemInput) {
  return json<ItemDetail>(
    await api().workspace[":workspaceId"].$post({
      param: { workspaceId },
      json: body,
    }),
  );
}

export async function bulkUpdateItems(
  workspaceId: string,
  body: BulkUpdateItemsInput,
) {
  return json<{ updated: number }>(
    await api().workspace[":workspaceId"]["bulk-update"].$post({
      param: { workspaceId },
      json: body,
    }),
  );
}

export async function importItems(
  workspaceId: string,
  body: { csv: string; dryRun?: boolean; createMissing?: boolean },
) {
  return json<ImportItemsReport>(
    await api().workspace[":workspaceId"].import.$post({
      param: { workspaceId },
      json: body,
    }),
  );
}

export async function getItem(itemId: string) {
  return json<ItemDetail>(
    await api().item[":itemId"].$get({ param: { itemId } }),
  );
}

export async function updateItem(itemId: string, body: UpdateItemInput) {
  return json<ItemDetail>(
    await api().item[":itemId"].$patch({ param: { itemId }, json: body }),
  );
}

export async function renumberItem(itemId: string, number: string) {
  return json<ItemDetail>(
    await api().item[":itemId"].renumber.$post({
      param: { itemId },
      json: { number },
    }),
  );
}

export async function deleteItem(itemId: string) {
  return json<{ id: string; deleted: true }>(
    await api().item[":itemId"].$delete({ param: { itemId } }),
  );
}

export async function createRevision(itemId: string, revision?: string) {
  return json<CreatedRevision>(
    await api().item[":itemId"].revisions.$post({
      param: { itemId },
      json: revision ? { revision } : {},
    }),
  );
}

export async function releaseItem(
  itemId: string,
  acknowledgedWarnings: string[],
  useInBoms = false,
) {
  return json<ItemDetail>(
    await api().item[":itemId"].release.$post({
      param: { itemId },
      json: { acknowledgedWarnings, useInBoms },
    }),
  );
}

export async function obsoleteItem(
  itemId: string,
  acknowledgedWarnings: string[],
) {
  return json<ItemDetail>(
    await api().item[":itemId"].obsolete.$post({
      param: { itemId },
      json: { acknowledgedWarnings },
    }),
  );
}

/** Moves the BOM lines that use an older revision of this number to it. */
export async function moveBomsToRevision(
  itemId: string,
  acknowledgedWarnings: string[],
) {
  return json<UseInBomsResult>(
    await api().item[":itemId"]["use-in-boms"].$post({
      param: { itemId },
      json: { acknowledgedWarnings },
    }),
  );
}

export async function listItemTasks(itemId: string) {
  return json<ItemTasks>(
    await api().item[":itemId"].tasks.$get({ param: { itemId } }),
  );
}

export async function getSupersession(itemId: string) {
  return json<ItemSupersession>(
    await api().item[":itemId"].supersession.$get({ param: { itemId } }),
  );
}

export async function setSupersession(
  itemId: string,
  body: SetSupersessionInput,
) {
  return json<ItemSupersession>(
    await api().item[":itemId"].supersession.$put({
      param: { itemId },
      json: body,
    }),
  );
}

export async function clearSupersession(itemId: string) {
  return json<ItemSupersession>(
    await api().item[":itemId"].supersession.$delete({ param: { itemId } }),
  );
}

// --- categories and settings ------------------------------------------------

export async function listCategories(
  workspaceId: string,
  includeArchived: boolean,
) {
  return json<CategoryList>(
    await api().workspace[":workspaceId"].categories.$get({
      param: { workspaceId },
      query: includeArchived ? { includeArchived: "true" } : {},
    }),
  );
}

export async function createCategory(
  workspaceId: string,
  body: CreateCategoryInput,
) {
  return json<ItemCategory>(
    await api().workspace[":workspaceId"].categories.$post({
      param: { workspaceId },
      json: body,
    }),
  );
}

export async function updateCategory(
  categoryId: string,
  body: UpdateCategoryInput,
) {
  return json<ItemCategory>(
    await api().category[":categoryId"].$patch({
      param: { categoryId },
      json: body,
    }),
  );
}

export async function deleteCategory(categoryId: string) {
  return json<{ id: string; deleted: true }>(
    await api().category[":categoryId"].$delete({ param: { categoryId } }),
  );
}

export async function getItemSettings(workspaceId: string) {
  return json<ItemSettings>(
    await api().workspace[":workspaceId"].settings.$get({
      param: { workspaceId },
    }),
  );
}

export async function updateItemSettings(
  workspaceId: string,
  body: UpdateItemSettingsInput,
) {
  return json<ItemSettings>(
    await api().workspace[":workspaceId"].settings.$patch({
      param: { workspaceId },
      json: body,
    }),
  );
}

// --- a task's items -----------------------------------------------------------

export async function getTaskItems(taskId: string) {
  return json<TaskItems>(
    await api().task[":taskId"].$get({ param: { taskId } }),
  );
}

export async function setTaskItems(taskId: string, body: SetTaskItemsInput) {
  return json<TaskItems>(
    await api().task[":taskId"].$put({ param: { taskId }, json: body }),
  );
}

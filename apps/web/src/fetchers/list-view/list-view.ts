import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// Saved views and the bulk "change one field" of the app lists.

const api = () => client["list-view"][":workspaceId"];
const one = () => api()[":viewId"];
type Api = ReturnType<typeof api>;

export type ListViews = InferResponseType<Api["$get"], 200>;
export type ListView = ListViews["views"][number];
export type ListKey = ListView["list"];
export type CreateListViewInput = InferRequestType<Api["$post"]>["json"];
export type UpdateListViewInput = InferRequestType<
  ReturnType<typeof one>["$patch"]
>["json"];
export type BulkUpdateInput = InferRequestType<
  Api["bulk-update"]["$post"]
>["json"];
export type BulkUpdateResult = InferResponseType<
  Api["bulk-update"]["$post"],
  200
>;

async function json<T>(response: Response): Promise<T> {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return (await response.json()) as T;
}

export async function listListViews(workspaceId: string, list: ListKey) {
  return json<ListViews>(
    await api().$get({ param: { workspaceId }, query: { list } }),
  );
}

export async function createListView(
  workspaceId: string,
  input: CreateListViewInput,
) {
  return json<ListView>(
    await api().$post({ param: { workspaceId }, json: input }),
  );
}

export async function updateListView(
  workspaceId: string,
  viewId: string,
  input: UpdateListViewInput,
) {
  return json<ListView>(
    await one().$patch({ param: { workspaceId, viewId }, json: input }),
  );
}

export async function deleteListView(workspaceId: string, viewId: string) {
  const response = await one().$delete({ param: { workspaceId, viewId } });
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
}

export async function bulkUpdateListRows(
  workspaceId: string,
  input: BulkUpdateInput,
) {
  return json<BulkUpdateResult>(
    await api()["bulk-update"].$post({ param: { workspaceId }, json: input }),
  );
}

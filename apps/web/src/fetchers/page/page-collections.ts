import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// A person's saved page collections in a workspace.

async function ensureOk(response: Response) {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
}

export type PageCollection = InferResponseType<
  (typeof client)["page-collection"]["workspace"][":workspaceId"]["$get"],
  200
>[number];

export type PageCollectionRules = PageCollection["rules"];

export type PageCollectionPages = InferResponseType<
  (typeof client)["page-collection"][":id"]["pages"]["$get"],
  200
>;

export type PageCollectionPage = PageCollectionPages["pages"][number];

export type CreatePageCollectionRequest = InferRequestType<
  (typeof client)["page-collection"]["workspace"][":workspaceId"]["$post"]
>["json"];

export type UpdatePageCollectionRequest = InferRequestType<
  (typeof client)["page-collection"][":id"]["$patch"]
>["json"];

export async function listPageCollections(workspaceId: string) {
  const response = await client["page-collection"].workspace[
    ":workspaceId"
  ].$get({ param: { workspaceId } });
  await ensureOk(response);
  return response.json();
}

export async function getPageCollectionPages(collectionId: string) {
  const response = await client["page-collection"][":id"].pages.$get({
    param: { id: collectionId },
  });
  await ensureOk(response);
  return response.json();
}

export async function createPageCollection(
  workspaceId: string,
  json: CreatePageCollectionRequest,
) {
  const response = await client["page-collection"].workspace[
    ":workspaceId"
  ].$post({ param: { workspaceId }, json });
  await ensureOk(response);
  return response.json();
}

export async function updatePageCollection(
  collectionId: string,
  json: UpdatePageCollectionRequest,
) {
  const response = await client["page-collection"][":id"].$patch({
    param: { id: collectionId },
    json,
  });
  await ensureOk(response);
  return response.json();
}

export async function deletePageCollection(collectionId: string) {
  const response = await client["page-collection"][":id"].$delete({
    param: { id: collectionId },
  });
  await ensureOk(response);
  return response.json();
}

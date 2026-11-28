import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// Workspace-wide page tags and tagging a page.

async function ensureOk(response: Response) {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
}

export type PageTag = InferResponseType<
  (typeof client)["page-tag"]["workspace"][":workspaceId"]["$get"],
  200
>[number];

export type PageTagColor = PageTag["color"];

export type CreatePageTagRequest = InferRequestType<
  (typeof client)["page-tag"]["workspace"][":workspaceId"]["$post"]
>["json"];

export type UpdatePageTagRequest = InferRequestType<
  (typeof client)["page-tag"][":id"]["$patch"]
>["json"];

export async function listPageTags(workspaceId: string) {
  const response = await client["page-tag"].workspace[":workspaceId"].$get({
    param: { workspaceId },
  });
  await ensureOk(response);
  return response.json();
}

export async function createPageTag(
  workspaceId: string,
  json: CreatePageTagRequest,
) {
  const response = await client["page-tag"].workspace[":workspaceId"].$post({
    param: { workspaceId },
    json,
  });
  await ensureOk(response);
  return response.json();
}

export async function updatePageTag(tagId: string, json: UpdatePageTagRequest) {
  const response = await client["page-tag"][":id"].$patch({
    param: { id: tagId },
    json,
  });
  await ensureOk(response);
  return response.json();
}

export async function deletePageTag(tagId: string) {
  const response = await client["page-tag"][":id"].$delete({
    param: { id: tagId },
  });
  await ensureOk(response);
  return response.json();
}

/** Adds (`present`) or removes one tag on a page; returns the page's tags. */
export async function setPageTag(
  pageId: string,
  tagId: string,
  present: boolean,
) {
  const route = client["page-tag"].page[":pageId"][":tagId"];
  const response = present
    ? await route.$put({ param: { pageId, tagId } })
    : await route.$delete({ param: { pageId, tagId } });
  await ensureOk(response);
  return response.json();
}

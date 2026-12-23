import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// Sites: plants, warehouses and offices of a workspace (platform frame).

type ListApi = (typeof client)["workspace"][":workspaceId"]["sites"];
type SiteApi = (typeof client)["site"][":siteId"];
const listApi = (): ListApi => client.workspace[":workspaceId"].sites;
const siteApi = (): SiteApi => client.site[":siteId"];

export type Site = InferResponseType<ListApi["$get"], 200>[number];
export type CreateSiteInput = InferRequestType<ListApi["$post"]>["json"];
export type UpdateSiteInput = InferRequestType<SiteApi["$patch"]>["json"];

async function ok(response: Response) {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
}

export async function listSites(
  workspaceId: string,
  includeArchived = false,
): Promise<Site[]> {
  const response = await listApi().$get({
    param: { workspaceId },
    query: includeArchived ? { includeArchived: "true" } : {},
  });
  await ok(response);
  return (await response.json()) as Site[];
}

export async function createSite(workspaceId: string, json: CreateSiteInput) {
  const response = await listApi().$post({ param: { workspaceId }, json });
  await ok(response);
  return (await response.json()) as Site;
}

export async function updateSite(siteId: string, json: UpdateSiteInput) {
  const response = await siteApi().$patch({ param: { siteId }, json });
  await ok(response);
  return (await response.json()) as Site;
}

export async function deleteSite(siteId: string) {
  const response = await siteApi().$delete({ param: { siteId } });
  await ok(response);
}

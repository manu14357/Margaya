import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";
import { fileNameFromDisposition } from "@/lib/task-export/file-name";

// The asset and location register (asset:read/create/update/delete): a
// workspace list of things tasks point at. Not a maintenance or inventory
// system; it keeps no quantities, costs or meters.

type Api = (typeof client)["asset-register"];
// Read on use, so modules that mock @margaya/libs can still import this file.
const api = (): Api => client["asset-register"];

export type AssetListResponse = InferResponseType<
  Api["workspace"][":workspaceId"]["$get"],
  200
>;
export type AssetListItem = AssetListResponse["items"][number];
export type AssetDetail = InferResponseType<Api[":id"]["$get"], 200>;
export type AssetHistory = InferResponseType<
  Api[":id"]["history"]["$get"],
  200
>;
export type LinkedAsset = InferResponseType<
  Api["task"][":taskId"]["$get"],
  200
>["items"][number];
export type AssetImportResult = InferResponseType<
  Api["workspace"][":workspaceId"]["import"]["$post"],
  200
>;
export type AssetReportLinks = InferResponseType<
  Api["report-links"]["$post"],
  200
>;
export type CreateAssetInput = InferRequestType<Api["$post"]>["json"];
export type UpdateAssetInput = InferRequestType<Api[":id"]["$patch"]>["json"];
export type AssetListQuery = InferRequestType<
  Api["workspace"][":workspaceId"]["$get"]
>["query"];
export type AssetKind = AssetListItem["kind"];
export type AssetStatus = AssetListItem["status"];

async function ok(response: Response) {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
}

export async function listAssets(workspaceId: string, query: AssetListQuery) {
  const response = await api().workspace[":workspaceId"].$get({
    param: { workspaceId },
    query,
  });
  await ok(response);
  return (await response.json()) as AssetListResponse;
}

export async function getAsset(id: string) {
  const response = await api()[":id"].$get({ param: { id } });
  await ok(response);
  return (await response.json()) as AssetDetail;
}

export async function getAssetHistory(id: string) {
  const response = await api()[":id"].history.$get({ param: { id } });
  await ok(response);
  return (await response.json()) as AssetHistory;
}

export async function createAsset(json: CreateAssetInput) {
  const response = await api().$post({ json });
  await ok(response);
  return response.json();
}

export async function updateAsset(id: string, json: UpdateAssetInput) {
  const response = await api()[":id"].$patch({ param: { id }, json });
  await ok(response);
  return response.json();
}

export async function deleteAsset(id: string) {
  const response = await api()[":id"].$delete({ param: { id } });
  await ok(response);
  return response.json();
}

export async function getTaskAssets(taskId: string) {
  const response = await api().task[":taskId"].$get({ param: { taskId } });
  await ok(response);
  return ((await response.json()) as { items: LinkedAsset[] }).items;
}

export async function setTaskAssets(taskId: string, assetIds: string[]) {
  const response = await api().task[":taskId"].$put({
    param: { taskId },
    json: { assetIds },
  });
  await ok(response);
  return ((await response.json()) as { items: LinkedAsset[] }).items;
}

export async function importAssets(
  workspaceId: string,
  csv: string,
  dryRun: boolean,
) {
  const response = await api().workspace[":workspaceId"].import.$post({
    param: { workspaceId },
    json: { csv, dryRun },
  });
  await ok(response);
  return (await response.json()) as AssetImportResult;
}

export async function createAssetReportLinks(
  projectId: string,
  assetIds: string[],
) {
  const response = await api()["report-links"].$post({
    json: { projectId, assetIds },
  });
  await ok(response);
  return (await response.json()) as AssetReportLinks;
}

/** The whole register as a CSV file, through the authorized route. */
export async function exportAssets(workspaceId: string) {
  const response = await api().workspace[":workspaceId"].export.$get({
    param: { workspaceId },
  });
  await ok(response);
  const blob = await response.blob();
  const fileName = fileNameFromDisposition(
    response.headers.get("Content-Disposition"),
    "assets-and-locations.csv",
  );
  return { blob, fileName };
}

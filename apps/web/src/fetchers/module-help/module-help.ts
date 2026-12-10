import type { AppKey } from "@margaya/apps";
import { client } from "@margaya/libs";
import type { InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// A module's intro card: its setup checklist and sample data.

type Api = (typeof client)["workspace"][":workspaceId"]["apps"][":appKey"];
// Read on use, so modules that mock @margaya/libs can still import this file.
const api = (): Api => client.workspace[":workspaceId"].apps[":appKey"];

export type ModuleSetup = InferResponseType<Api["setup"]["$get"], 200>;
export type RemovedSampleData = InferResponseType<
  Api["sample-data"]["$delete"],
  200
>;

async function ok(response: Response) {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
}

export async function getModuleSetup(
  workspaceId: string,
  appKey: AppKey,
): Promise<ModuleSetup> {
  const response = await api().setup.$get({ param: { workspaceId, appKey } });
  await ok(response);
  return (await response.json()) as ModuleSetup;
}

export async function loadModuleSampleData(
  workspaceId: string,
  appKey: AppKey,
  locale?: string,
): Promise<ModuleSetup> {
  const response = await api()["sample-data"].$post({
    param: { workspaceId, appKey },
    json: locale ? { locale } : {},
  });
  await ok(response);
  return (await response.json()) as ModuleSetup;
}

export async function removeModuleSampleData(
  workspaceId: string,
  appKey: AppKey,
): Promise<RemovedSampleData> {
  const response = await api()["sample-data"].$delete({
    param: { workspaceId, appKey },
  });
  await ok(response);
  return (await response.json()) as RemovedSampleData;
}

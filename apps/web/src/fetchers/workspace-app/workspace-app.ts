import type { AppKey } from "@margaya/apps";
import { client } from "@margaya/libs";
import type { InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// Customize sidebar → Modules: the per-workspace switch of each optional app, and each
// app's workspace-level settings.

type Api = (typeof client)["workspace"][":workspaceId"]["apps"];
// Read on use, so modules that mock @margaya/libs can still import this file.
const api = (): Api => client.workspace[":workspaceId"].apps;

export type WorkspaceAppList = InferResponseType<Api["$get"], 200>;
export type WorkspaceAppEntry = WorkspaceAppList["apps"][number];
export type WorkspaceAppSettings = InferResponseType<
  Api[":appKey"]["settings"]["$get"],
  200
>;

async function ok(response: Response) {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
}

export async function listWorkspaceApps(
  workspaceId: string,
): Promise<WorkspaceAppList> {
  const response = await api().$get({ param: { workspaceId } });
  await ok(response);
  return (await response.json()) as WorkspaceAppList;
}

export async function setWorkspaceApp(
  workspaceId: string,
  appKey: AppKey,
  enabled: boolean,
): Promise<WorkspaceAppList> {
  const response = await api()[":appKey"].$put({
    param: { workspaceId, appKey },
    json: { enabled },
  });
  await ok(response);
  return (await response.json()) as WorkspaceAppList;
}

export async function getWorkspaceAppSettings(
  workspaceId: string,
  appKey: AppKey,
): Promise<WorkspaceAppSettings> {
  const response = await api()[":appKey"].settings.$get({
    param: { workspaceId, appKey },
  });
  await ok(response);
  return (await response.json()) as WorkspaceAppSettings;
}

export async function updateWorkspaceAppSettings(
  workspaceId: string,
  appKey: AppKey,
  settings: Record<string, unknown>,
): Promise<WorkspaceAppSettings> {
  const response = await api()[":appKey"].settings.$patch({
    param: { workspaceId, appKey },
    json: { settings },
  });
  await ok(response);
  return (await response.json()) as WorkspaceAppSettings;
}

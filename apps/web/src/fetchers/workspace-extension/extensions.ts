import { client } from "@margaya/libs";
import type { InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// Extensions: a workspace's own small apps, shown as a project tab or a task
// button inside a sandboxed frame.

type ListApi = (typeof client)["workspace"][":workspaceId"]["extensions"];
type OneApi = ListApi[":extensionId"];
const listApi = (): ListApi => client.workspace[":workspaceId"].extensions;
const oneApi = (): OneApi =>
  client.workspace[":workspaceId"].extensions[":extensionId"];

export type WorkspaceExtension = InferResponseType<
  ListApi["$get"],
  200
>["extensions"][number];
export type AvailableExtension = InferResponseType<
  ListApi["available"]["$get"],
  200
>["extensions"][number];
export type ExtensionPlacement = WorkspaceExtension["placement"];
export type ExtensionLaunch = InferResponseType<OneApi["launch"]["$post"], 200>;
export type ExtensionInput = {
  name: string;
  url: string;
  placement: ExtensionPlacement;
  permission: string | null;
};

async function ok(response: Response) {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
}

export async function listExtensions(
  workspaceId: string,
): Promise<WorkspaceExtension[]> {
  const response = await listApi().$get({ param: { workspaceId } });
  await ok(response);
  const body = (await response.json()) as {
    extensions: WorkspaceExtension[];
  };
  return body.extensions;
}

export async function listAvailableExtensions(
  workspaceId: string,
  placement: ExtensionPlacement,
): Promise<AvailableExtension[]> {
  const response = await listApi().available.$get({
    param: { workspaceId },
    query: { placement },
  });
  await ok(response);
  const body = (await response.json()) as {
    extensions: AvailableExtension[];
  };
  return body.extensions;
}

export async function createExtension(
  workspaceId: string,
  json: ExtensionInput,
) {
  const response = await listApi().$post({ param: { workspaceId }, json });
  await ok(response);
  return (await response.json()) as {
    extension: WorkspaceExtension;
    secret: string;
  };
}

export async function updateExtension(
  workspaceId: string,
  extensionId: string,
  json: Partial<ExtensionInput> & { enabled?: boolean },
) {
  const response = await oneApi().$patch({
    param: { workspaceId, extensionId },
    json,
  });
  await ok(response);
  return (await response.json()) as WorkspaceExtension;
}

export async function rotateExtensionSecret(
  workspaceId: string,
  extensionId: string,
) {
  const response = await oneApi().secret.$post({
    param: { workspaceId, extensionId },
  });
  await ok(response);
  return (await response.json()) as {
    extension: WorkspaceExtension;
    secret: string;
  };
}

export async function deleteExtension(
  workspaceId: string,
  extensionId: string,
) {
  const response = await oneApi().$delete({
    param: { workspaceId, extensionId },
  });
  await ok(response);
}

export async function launchExtension(
  workspaceId: string,
  extensionId: string,
  json: { projectId?: string; taskId?: string },
): Promise<ExtensionLaunch> {
  const response = await oneApi().launch.$post({
    param: { workspaceId, extensionId },
    json,
  });
  await ok(response);
  return (await response.json()) as ExtensionLaunch;
}

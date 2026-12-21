import { client } from "@margaya/libs";
import type { InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// Workspace groups: named sets of members picked together in assignments.

type ListApi = (typeof client)["workspace"][":workspaceId"]["groups"];
type GroupApi = ListApi[":groupId"];
const listApi = (): ListApi => client.workspace[":workspaceId"].groups;
const groupApi = (): GroupApi =>
  client.workspace[":workspaceId"].groups[":groupId"];

export type WorkspaceGroup = InferResponseType<
  ListApi["$get"],
  200
>["groups"][number];

async function ok(response: Response) {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
}

export async function listGroups(
  workspaceId: string,
): Promise<WorkspaceGroup[]> {
  const response = await listApi().$get({ param: { workspaceId } });
  await ok(response);
  const body = (await response.json()) as { groups: WorkspaceGroup[] };
  return body.groups;
}

export async function createGroup(
  workspaceId: string,
  json: { name: string; memberIds?: string[] },
) {
  const response = await listApi().$post({ param: { workspaceId }, json });
  await ok(response);
  return (await response.json()) as WorkspaceGroup;
}

export async function renameGroup(
  workspaceId: string,
  groupId: string,
  name: string,
) {
  const response = await groupApi().$patch({
    param: { workspaceId, groupId },
    json: { name },
  });
  await ok(response);
  return (await response.json()) as WorkspaceGroup;
}

export async function setGroupMembers(
  workspaceId: string,
  groupId: string,
  memberIds: string[],
) {
  const response = await groupApi().members.$put({
    param: { workspaceId, groupId },
    json: { memberIds },
  });
  await ok(response);
  return (await response.json()) as WorkspaceGroup;
}

export async function deleteGroup(workspaceId: string, groupId: string) {
  const response = await groupApi().$delete({
    param: { workspaceId, groupId },
  });
  await ok(response);
}

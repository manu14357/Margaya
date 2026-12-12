import type { WorkspaceKind } from "@margaya/apps";
import { client } from "@margaya/libs";
import { HttpError } from "@/lib/http-error";

/** What switching the workspace type would do; changes nothing. */
export async function previewWorkspaceKind(
  workspaceId: string,
  kind: WorkspaceKind,
) {
  const response = await client.workspace[":workspaceId"].kind.preview.$get({
    param: { workspaceId },
    query: { kind },
  });
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return response.json();
}

export type WorkspaceKindPreview = Awaited<
  ReturnType<typeof previewWorkspaceKind>
>;

/** Switches the type and its apps in one step; nothing is deleted. */
export async function switchWorkspaceKind(
  workspaceId: string,
  kind: WorkspaceKind,
) {
  const response = await client.workspace[":workspaceId"].kind.$put({
    param: { workspaceId },
    json: { kind },
  });
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return response.json();
}

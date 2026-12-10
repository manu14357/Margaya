import { client } from "@margaya/libs";
import type { InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// Owner-only workspace backups (made on the export queue, downloaded and
// deleted through the export routes) and restores into a new workspace.

export type WorkspaceBackupList = InferResponseType<
  (typeof client)["workspace-backup"]["$get"],
  200
>;
export type WorkspaceBackup = WorkspaceBackupList["items"][number];
export type WorkspaceRestore = InferResponseType<
  (typeof client)["workspace-restore"][":id"]["$get"],
  200
>;
export type WorkspaceRestoreReport = NonNullable<WorkspaceRestore["report"]>;

async function fail(response: Response): Promise<never> {
  throw new HttpError(response.status, await response.text());
}

export async function listWorkspaceBackups(
  workspaceId: string,
): Promise<WorkspaceBackupList> {
  const response = await client["workspace-backup"].$get({
    query: { workspaceId },
  });
  if (!response.ok) return fail(response);
  return response.json();
}

export async function createWorkspaceBackup(input: {
  workspaceId: string;
  includeFiles: boolean;
}) {
  const response = await client["workspace-backup"].$post({ json: input });
  if (!response.ok) return fail(response);
  return response.json();
}

/**
 * Sends a backup file as the raw request body. A dry run reads it and
 * writes nothing; otherwise it is restored into a new workspace.
 */
export async function startWorkspaceRestore({
  file,
  fileName,
  dryRun,
  name,
}: {
  file: Blob;
  fileName: string;
  dryRun: boolean;
  name?: string;
}): Promise<WorkspaceRestore> {
  const response = await client["workspace-restore"].$post(
    {
      query: {
        dryRun: dryRun ? "true" : "false",
        fileName: fileName.slice(0, 255),
        ...(name ? { name } : {}),
      },
    },
    { init: { body: new Blob([file], { type: "application/zip" }) } },
  );
  if (!response.ok) return fail(response);
  return (await response.json()) as WorkspaceRestore;
}

export async function listWorkspaceRestores() {
  const response = await client["workspace-restore"].$get();
  if (!response.ok) return fail(response);
  return response.json();
}

export async function getWorkspaceRestore(
  id: string,
): Promise<WorkspaceRestore> {
  const response = await client["workspace-restore"][":id"].$get({
    param: { id },
  });
  if (!response.ok) return fail(response);
  return response.json();
}

export async function deleteWorkspaceRestore(id: string) {
  const response = await client["workspace-restore"][":id"].$delete({
    param: { id },
  });
  if (!response.ok) return fail(response);
  return response.json();
}

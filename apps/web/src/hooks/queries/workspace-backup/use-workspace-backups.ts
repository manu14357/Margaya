import { useQuery } from "@tanstack/react-query";
import {
  getWorkspaceRestore,
  listWorkspaceBackups,
  listWorkspaceRestores,
} from "@/fetchers/workspace-backup/workspace-backup";

const POLL_MS = 3_000;

export const workspaceBackupQueryKeys = {
  backups: (workspaceId: string) => ["workspace-backups", workspaceId] as const,
  restores: () => ["workspace-restores"] as const,
  restore: (id: string) => ["workspace-restores", id] as const,
};

const ACTIVE = new Set(["queued", "processing"]);

/** The workspace's backups, newest first; polls while one is being made. */
export function useWorkspaceBackups(workspaceId: string | undefined) {
  return useQuery({
    queryKey: workspaceBackupQueryKeys.backups(workspaceId ?? ""),
    queryFn: () => listWorkspaceBackups(workspaceId ?? ""),
    enabled: Boolean(workspaceId),
    refetchInterval: (query) =>
      query.state.data?.items.some((item) => ACTIVE.has(item.status))
        ? POLL_MS
        : false,
  });
}

/** The caller's own checks and restores; polls while one runs. */
export function useWorkspaceRestores() {
  return useQuery({
    queryKey: workspaceBackupQueryKeys.restores(),
    queryFn: listWorkspaceRestores,
    refetchInterval: (query) =>
      query.state.data?.items.some((item) => item.status === "running")
        ? POLL_MS
        : false,
  });
}

/** One check or restore, polled until it finishes. */
export function useWorkspaceRestore(id: string | null) {
  return useQuery({
    queryKey: workspaceBackupQueryKeys.restore(id ?? ""),
    queryFn: () => getWorkspaceRestore(id ?? ""),
    enabled: Boolean(id),
    refetchInterval: (query) =>
      query.state.data?.status === "running" ? POLL_MS : false,
  });
}

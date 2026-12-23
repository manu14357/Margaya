import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  createWorkspaceBackup,
  deleteWorkspaceRestore,
  startWorkspaceRestore,
} from "@/fetchers/workspace-backup/workspace-backup";
import { workspaceBackupQueryKeys } from "@/hooks/queries/workspace-backup/use-workspace-backups";

export function useCreateWorkspaceBackup(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (includeFiles: boolean) =>
      createWorkspaceBackup({ workspaceId, includeFiles }),
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: workspaceBackupQueryKeys.backups(workspaceId),
      }),
  });
}

export function useStartWorkspaceRestore() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: startWorkspaceRestore,
    onSuccess: (run) => {
      queryClient.setQueryData(workspaceBackupQueryKeys.restore(run.id), run);
    },
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: workspaceBackupQueryKeys.restores(),
      }),
  });
}

export function useDeleteWorkspaceRestore() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: deleteWorkspaceRestore,
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: workspaceBackupQueryKeys.restores(),
      }),
  });
}

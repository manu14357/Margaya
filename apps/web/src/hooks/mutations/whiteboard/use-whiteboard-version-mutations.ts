import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  deleteWhiteboardVersion,
  restoreWhiteboardVersion,
  saveWhiteboardVersion,
} from "@/fetchers/whiteboard/whiteboard-versions";
import { whiteboardQueryKeys } from "@/hooks/queries/whiteboard/whiteboard-query-keys";

// Version history mutations. Like the other whiteboard mutations they skip
// the task-query refresh and name `whiteboardId`, never `id`. The project
// socket updates other tabs; this tab refreshes its versions list here.

const meta = { refreshTaskQueries: false };

function useRefreshVersions() {
  const queryClient = useQueryClient();
  return (whiteboardId: string) =>
    queryClient.invalidateQueries({
      queryKey: whiteboardQueryKeys.versions(whiteboardId),
    });
}

/** Saves the board as it is now, optionally named. */
export function useSaveWhiteboardVersion() {
  const refresh = useRefreshVersions();
  return useMutation({
    meta,
    mutationFn: ({
      whiteboardId,
      name,
    }: {
      whiteboardId: string;
      name: string | null;
    }) => saveWhiteboardVersion(whiteboardId, name),
    onSettled: (_data, _error, { whiteboardId }) => refresh(whiteboardId),
  });
}

/**
 * Restores a version. The server changes the live board, which every open
 * copy receives over its board socket, and records the restore.
 */
export function useRestoreWhiteboardVersion() {
  const queryClient = useQueryClient();
  const refresh = useRefreshVersions();
  return useMutation({
    meta,
    mutationFn: ({
      whiteboardId,
      versionId,
    }: {
      whiteboardId: string;
      versionId: string;
    }) => restoreWhiteboardVersion(whiteboardId, versionId),
    onSettled: (_data, _error, { whiteboardId }) => {
      void refresh(whiteboardId);
      // The header's content version, for previews of the current board.
      void queryClient.invalidateQueries({
        queryKey: whiteboardQueryKeys.detail(whiteboardId),
        exact: true,
      });
    },
  });
}

/** Deletes a manual version. */
export function useDeleteWhiteboardVersion() {
  const refresh = useRefreshVersions();
  return useMutation({
    meta,
    mutationFn: ({
      whiteboardId,
      versionId,
    }: {
      whiteboardId: string;
      versionId: string;
    }) => deleteWhiteboardVersion(whiteboardId, versionId),
    onSettled: (_data, _error, { whiteboardId }) => refresh(whiteboardId),
  });
}

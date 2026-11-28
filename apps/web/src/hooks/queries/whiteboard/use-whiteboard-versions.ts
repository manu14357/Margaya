import { useQuery } from "@tanstack/react-query";
import { listWhiteboardVersions } from "@/fetchers/whiteboard/whiteboard-versions";
import { isTerminalWhiteboardError } from "./use-whiteboard";
import { whiteboardQueryKeys } from "./whiteboard-query-keys";

/**
 * A board's saved versions, newest first; loaded while the history panel
 * is open. The project socket's `whiteboard.versions_changed` hint
 * refreshes it (see whiteboard-realtime.ts).
 */
export function useWhiteboardVersions(
  whiteboardId: string,
  { enabled = true }: { enabled?: boolean } = {},
) {
  return useQuery({
    queryKey: whiteboardQueryKeys.versions(whiteboardId),
    queryFn: () => listWhiteboardVersions(whiteboardId),
    enabled: Boolean(whiteboardId) && enabled,
    select: (data) => data.versions,
    retry: (failureCount, error) =>
      !isTerminalWhiteboardError(error) && failureCount < 2,
  });
}

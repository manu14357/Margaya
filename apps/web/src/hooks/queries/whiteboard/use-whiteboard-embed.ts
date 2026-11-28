import { useQuery } from "@tanstack/react-query";
import { getWhiteboard } from "@/fetchers/whiteboard/whiteboards";
import { isTerminalWhiteboardError } from "./use-whiteboard";
import { whiteboardQueryKeys } from "./whiteboard-query-keys";

/**
 * A board embedded in a page: its header data (title, icon, content
 * version), shared with the board's own screen. The project socket refreshes
 * it a few seconds after every save of a board in the page's project
 * (WHITEBOARD_CONTENT_UPDATED); a board of another project, or a closed
 * socket, catches up once a minute.
 */
export function useWhiteboardEmbed(whiteboardId: string) {
  return useQuery({
    queryKey: whiteboardQueryKeys.detail(whiteboardId),
    queryFn: () => getWhiteboard(whiteboardId),
    enabled: Boolean(whiteboardId),
    refetchInterval: 60_000,
    staleTime: 15_000,
    retry: (failureCount, error) =>
      !isTerminalWhiteboardError(error) && failureCount < 2,
  });
}

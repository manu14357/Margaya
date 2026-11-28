import type { QueryClient } from "@tanstack/react-query";
import { invalidateWhiteboardQueries } from "@/hooks/mutations/whiteboard/invalidate-whiteboard-queries";
import { whiteboardQueryKeys } from "@/hooks/queries/whiteboard/whiteboard-query-keys";

type WhiteboardHint = {
  type?: unknown;
  projectId?: unknown;
  whiteboardId?: unknown;
};

/** The project socket's hint for any board change (ids only, no content). */
export const WHITEBOARD_CHANGED = "whiteboard.changed";

/** The project socket's narrow, faster hint for a board's saved content. */
export const WHITEBOARD_CONTENT_UPDATED = "WHITEBOARD_CONTENT_UPDATED";

/** A board's version history changed: only its versions list refetches. */
export const WHITEBOARD_VERSIONS_CHANGED = "whiteboard.versions_changed";

/**
 * Applies a `WHITEBOARD_CONTENT_UPDATED` hint (see above) or a
 * `whiteboard.changed` hint: the project's lists, the board's
 * header, stored copy and history, the trash and the tasks' board lists refetch
 * (only mounted queries do). Open boards get their content over their own
 * socket. Returns false for any other message.
 */
export function handleWhiteboardHint(
  queryClient: QueryClient,
  message: WhiteboardHint,
): boolean {
  if (message.type === WHITEBOARD_CONTENT_UPDATED) {
    // A save, a few seconds after drawing: only the board's header data
    // (content version) refetches, so embeds in pages redraw their preview.
    if (typeof message.whiteboardId === "string" && message.whiteboardId) {
      queryClient.invalidateQueries({
        queryKey: whiteboardQueryKeys.detail(message.whiteboardId),
      });
    }
    return true;
  }
  if (message.type === WHITEBOARD_VERSIONS_CHANGED) {
    if (typeof message.whiteboardId === "string" && message.whiteboardId) {
      void queryClient.invalidateQueries({
        queryKey: whiteboardQueryKeys.versions(message.whiteboardId),
      });
    }
    return true;
  }
  if (message.type !== WHITEBOARD_CHANGED) return false;
  const projectId =
    typeof message.projectId === "string" ? message.projectId : null;
  const whiteboardId =
    typeof message.whiteboardId === "string" ? message.whiteboardId : null;
  // The hint doesn't say what changed: a rename, a save (new task cards), a
  // trash or a restore all look the same.
  invalidateWhiteboardQueries(queryClient, {
    projectId,
    whiteboardId,
    trash: true,
    taskBoards: true,
  });
  return true;
}

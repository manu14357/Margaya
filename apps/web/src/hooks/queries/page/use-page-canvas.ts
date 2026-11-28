import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ensurePageCanvas,
  getPageCanvas,
  type PageCanvasInfo,
  type PageViewMode,
  setPageViewMode,
} from "@/fetchers/page/page-canvas";
import { pageQueryKeys } from "./page-query-keys";

// Under the page's detail key, so the PAGE_UPDATED hint (sent when someone
// else creates the canvas) refetches it with the page.
export const pageCanvasKey = (pageId: string) =>
  [...pageQueryKeys.detail(pageId), "canvas"] as const;

/** Whether the page can show as a canvas, its board, and the reader's mode. */
export function usePageCanvas(pageId: string, enabled = true) {
  return useQuery({
    queryKey: pageCanvasKey(pageId),
    queryFn: () => getPageCanvas(pageId),
    enabled: enabled && Boolean(pageId),
    staleTime: 60_000,
  });
}

/** Opens the page's canvas, creating it the first time. */
export function useEnsurePageCanvas(pageId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => ensurePageCanvas(pageId),
    onSuccess: ({ whiteboardId }) => {
      queryClient.setQueryData<PageCanvasInfo>(pageCanvasKey(pageId), (old) =>
        old ? { ...old, whiteboardId, canCreate: false } : old,
      );
      void queryClient.invalidateQueries({ queryKey: pageCanvasKey(pageId) });
    },
  });
}

/** Remembers the reader's mode; the screen switches at once either way. */
export function useSetPageViewMode(pageId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (mode: PageViewMode) => setPageViewMode(pageId, mode),
    onMutate: (mode) => {
      queryClient.setQueryData<PageCanvasInfo>(pageCanvasKey(pageId), (old) =>
        old ? { ...old, mode } : old,
      );
    },
  });
}

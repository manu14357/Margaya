import type { PageCardData } from "@margaya/whiteboard";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { getWhiteboardPageCards } from "@/fetchers/whiteboard/whiteboard-page-cards";
import { whiteboardQueryKeys } from "@/hooks/queries/whiteboard/whiteboard-query-keys";

// Live data for the board's page cards. A card stores only its page id; the
// API answers with the pages this viewer may open, and every other card is
// drawn as unavailable (in the viewer's language), never with a stale title.

/** What a card draws, plus where it leads. */
export type PageCard = PageCardData & {
  pageId: string;
  projectId: string | null;
  /** On public boards: the page's own public link token. */
  publicToken?: string;
};

export type PageCardLabels = {
  untitled: string;
  unavailable: string;
};

type ResolvedCard = {
  pageId: string;
  projectId: string | null;
  title: string;
  icon: string | null;
  excerpt: string;
  publicToken?: string;
  /** Page notes only: the page's content (page-canvas). */
  blocks?: PageCardData["blocks"];
  blockSources?: PageCardData["blockSources"];
  truncated?: boolean;
};

/**
 * Cards for every id: resolved ones from `resolved`, the rest unavailable.
 * Pure, so the editor and the public view agree.
 */
export function pageCardMap(
  pageIds: readonly string[],
  resolved: readonly ResolvedCard[] | undefined,
  labels: PageCardLabels,
): Map<string, PageCard> {
  const map = new Map<string, PageCard>();
  if (!resolved) return map;
  const byId = new Map(resolved.map((card) => [card.pageId, card]));
  for (const pageId of pageIds) {
    const card = byId.get(pageId);
    map.set(
      pageId,
      card
        ? { ...card, title: card.title.trim() || labels.untitled }
        : {
            pageId,
            projectId: null,
            title: labels.unavailable,
            icon: null,
            excerpt: "",
            unavailable: true,
          },
    );
  }
  return map;
}

const NO_NOTES: readonly string[] = [];

/**
 * Page cards of a signed-in board. The project socket refreshes a card when
 * its page's title, icon or saved text changes (page-realtime.ts); pages of
 * other projects, or a closed socket, catch up once a minute.
 */
export function usePageCards(
  whiteboardId: string,
  pageIds: readonly string[],
  options: {
    enabled: boolean;
    labels: PageCardLabels;
    /** Pages shown as page notes: their cards carry the content too. */
    noteIds?: readonly string[];
  },
): ReadonlyMap<string, PageCard> {
  const enabled =
    options.enabled && Boolean(whiteboardId) && pageIds.length > 0;
  const noteIds = options.noteIds ?? NO_NOTES;
  const query = useQuery({
    queryKey: whiteboardQueryKeys.pageCards(whiteboardId, pageIds, noteIds),
    queryFn: ({ signal }) =>
      getWhiteboardPageCards(whiteboardId, pageIds, signal, noteIds),
    enabled,
    staleTime: 30_000,
    refetchInterval: 60_000,
    placeholderData: (previous) => previous,
    retry: false,
  });
  const { untitled, unavailable } = options.labels;
  return useMemo(
    () => pageCardMap(pageIds, query.data?.cards, { untitled, unavailable }),
    [pageIds, query.data, untitled, unavailable],
  );
}

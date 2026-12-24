import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import {
  getReading,
  getReadingPage,
  listUnfinishedReadings,
  type MatchInput,
  matchReading,
} from "@/fetchers/ai-extract/readings";

export const readingKeys = {
  all: (workspaceId: string) => ["document-readings", workspaceId] as const,
  list: (workspaceId: string) =>
    ["document-readings", workspaceId, "list"] as const,
  one: (workspaceId: string, readingId: string) =>
    ["document-readings", workspaceId, readingId] as const,
  progress: (workspaceId: string, readingId: string) =>
    ["document-readings", workspaceId, readingId, "progress"] as const,
  match: (workspaceId: string, readingId: string, input: MatchInput) =>
    ["document-readings", workspaceId, readingId, "match", input] as const,
  page: (workspaceId: string, readingId: string, page: number) =>
    ["document-readings", workspaceId, readingId, "page", page] as const,
};

/** The caller's own documents that have no draft yet. */
export function useUnfinishedReadings(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: readingKeys.list(workspaceId),
    queryFn: () => listUnfinishedReadings(workspaceId),
    enabled,
  });
}

/** How often a document that is being read is asked how far it is. */
const PROGRESS_MS = 2000;

export function useReading(workspaceId: string, readingId: string) {
  return useQuery({
    queryKey: readingKeys.one(workspaceId, readingId),
    queryFn: () => getReading(workspaceId, readingId),
    retry: false,
    // Being read since before this page opened: look until it is done.
    refetchInterval: ({ state }) =>
      state.data?.progress ? PROGRESS_MS : false,
  });
}

/**
 * The parts read so far. Kept apart from the document itself, so a late
 * answer never puts an unread document over the finished one.
 */
export function useReadingProgress(
  workspaceId: string,
  readingId: string | null,
) {
  const { data } = useQuery({
    queryKey: readingKeys.progress(workspaceId, readingId ?? ""),
    queryFn: async () =>
      (await getReading(workspaceId, readingId ?? "")).progress,
    enabled: readingId !== null,
    refetchInterval: PROGRESS_MS,
    gcTime: 0,
    retry: false,
  });
  return data ?? null;
}

/**
 * The records the document may mean, found by code. Asked again when the
 * person picks another party or order; the old answer stays while it loads.
 */
export function useReadingMatch(
  workspaceId: string,
  readingId: string,
  input: MatchInput,
  enabled: boolean,
) {
  return useQuery({
    queryKey: readingKeys.match(workspaceId, readingId, input),
    queryFn: () => matchReading(workspaceId, readingId, input),
    enabled,
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
    retry: false,
  });
}

/** A page as an object URL, freed when it is no longer shown. */
export function useReadingPage(
  workspaceId: string,
  readingId: string,
  page: number,
  enabled: boolean,
) {
  const query = useQuery({
    queryKey: readingKeys.page(workspaceId, readingId, page),
    queryFn: () => getReadingPage(workspaceId, readingId, page),
    enabled,
    staleTime: Number.POSITIVE_INFINITY,
    refetchOnWindowFocus: false,
  });
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!query.data) {
      setUrl(null);
      return;
    }
    const next = URL.createObjectURL(query.data);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [query.data]);
  return { url, isError: query.isError, isLoading: query.isLoading };
}

import { useQuery } from "@tanstack/react-query";
import {
  getWallboardScreen,
  getWallboardSlide,
  listWallboards,
} from "@/fetchers/wallboard/wallboards";
import { HttpError } from "@/lib/http-error";

export const wallboardKeys = {
  all: ["wallboards"] as const,
  list: (projectId: string) => ["wallboards", projectId] as const,
  screen: (token: string) => ["wallboard-screen", token] as const,
  slide: (token: string, index: number) =>
    ["wallboard-screen", token, "slide", index] as const,
};

export function useWallboards(projectId: string, enabled = true) {
  return useQuery({
    queryKey: wallboardKeys.list(projectId),
    queryFn: () => listWallboards(projectId),
    enabled: enabled && Boolean(projectId),
  });
}

/** A link that is gone (404) won't come back by retrying. */
export function isGoneError(error: unknown): boolean {
  return error instanceof HttpError && error.status === 404;
}

const SCREEN_RETRY_MS = 15_000;

/**
 * The screen's summary, reloaded every `refreshSeconds` (30 by default).
 * A failed load keeps the last data and retries, so a screen that lost the
 * network comes back on its own.
 */
export function useWallboardScreen(token: string) {
  return useQuery({
    queryKey: wallboardKeys.screen(token),
    // The screen says itself that it is offline.
    meta: { showsRefreshErrors: true },
    queryFn: () => getWallboardScreen(token),
    refetchInterval: (query) =>
      isGoneError(query.state.error)
        ? false
        : query.state.error
          ? SCREEN_RETRY_MS
          : (query.state.data?.refreshSeconds ?? 30) * 1000,
    refetchIntervalInBackground: true,
    refetchOnReconnect: true,
    retry: (count, error) => !isGoneError(error) && count < 2,
  });
}

export function useWallboardSlide(
  token: string,
  index: number | null,
  refreshMs: number,
) {
  return useQuery({
    queryKey: wallboardKeys.slide(token, index ?? -1),
    meta: { showsRefreshErrors: true },
    queryFn: () => getWallboardSlide(token, index ?? 0),
    enabled: index !== null,
    refetchInterval: refreshMs,
    refetchIntervalInBackground: true,
    refetchOnReconnect: true,
    // Slides change every few seconds; a fresh one may show at once.
    staleTime: 10_000,
    retry: (count, error) => !isGoneError(error) && count < 2,
  });
}

import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  getPageCollectionPages,
  listPageCollections,
} from "@/fetchers/page/page-collections";
import { HttpError } from "@/lib/http-error";

// Every key starts with "page-collections", so one prefix invalidation
// refreshes the sidebar lists and every open collection.
export const pageCollectionKeys = {
  all: () => ["page-collections"] as const,
  list: (workspaceId: string) =>
    ["page-collections", "list", workspaceId] as const,
  pages: (collectionId: string) =>
    ["page-collections", "pages", collectionId] as const,
};

/** The caller's own collections in the workspace (sidebar order). */
export function usePageCollections(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: pageCollectionKeys.list(workspaceId),
    queryFn: () => listPageCollections(workspaceId),
    enabled: enabled && Boolean(workspaceId),
    staleTime: 60_000,
  });
}

/** A collection and the pages it holds for the caller right now. */
export function usePageCollectionPages(collectionId: string) {
  const defaultRetry = useQueryClient().getDefaultOptions().queries?.retry;
  return useQuery({
    queryKey: pageCollectionKeys.pages(collectionId),
    queryFn: () => getPageCollectionPages(collectionId),
    enabled: Boolean(collectionId),
    staleTime: 30_000,
    // A missing collection stays missing: show "not found" at once.
    retry: (failureCount, error) => {
      if (error instanceof HttpError && error.status === 404) return false;
      if (typeof defaultRetry === "function") {
        return defaultRetry(failureCount, error);
      }
      return typeof defaultRetry === "number"
        ? failureCount < defaultRetry
        : (defaultRetry ?? failureCount < 3);
    },
  });
}

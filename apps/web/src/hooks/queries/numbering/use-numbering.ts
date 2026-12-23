import { useQuery } from "@tanstack/react-query";
import {
  listNumberSequences,
  previewNextNumber,
} from "@/fetchers/numbering/numbering";

export const numberingKeys = {
  all: (workspaceId: string) => ["numbering", workspaceId] as const,
  list: (workspaceId: string) => ["numbering", workspaceId, "list"] as const,
  preview: (workspaceId: string, key: string, siteCode?: string) =>
    ["numbering", workspaceId, "preview", key, siteCode ?? ""] as const,
};

export function useNumberSequences(workspaceId: string | undefined) {
  return useQuery({
    queryKey: numberingKeys.list(workspaceId ?? ""),
    queryFn: () => listNumberSequences(workspaceId ?? ""),
    enabled: Boolean(workspaceId),
  });
}

/**
 * The next number as it would read now, for create forms. It is a preview:
 * the number is taken on save, so the saved record may get a later one.
 */
export function useNextNumberPreview(
  workspaceId: string | undefined,
  key: string,
  siteCode?: string,
) {
  return useQuery({
    queryKey: numberingKeys.preview(workspaceId ?? "", key, siteCode),
    queryFn: () => previewNextNumber(workspaceId ?? "", key, siteCode),
    enabled: Boolean(workspaceId && key),
    staleTime: 30 * 1000,
  });
}

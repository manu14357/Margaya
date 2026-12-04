import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  type AssetListQuery,
  getAsset,
  getAssetHistory,
  getTaskAssets,
  listAssets,
} from "@/fetchers/asset-register/asset-register";

// One prefix per workspace and one per item, so a change refreshes every
// list with a single invalidation.
export const assetKeys = {
  all: ["assets"] as const,
  lists: (workspaceId: string) => ["assets", "list", workspaceId] as const,
  list: (workspaceId: string, query: AssetListQuery) =>
    ["assets", "list", workspaceId, query] as const,
  detail: (id: string) => ["assets", "item", id] as const,
  history: (id: string) => ["assets", "item", id, "history"] as const,
  task: (taskId: string) => ["assets", "task", taskId] as const,
};

export function useAssets(
  workspaceId: string | undefined,
  query: AssetListQuery = {},
  enabled = true,
) {
  return useQuery({
    queryKey: assetKeys.list(workspaceId ?? "", query),
    queryFn: () => listAssets(workspaceId ?? "", query),
    enabled: enabled && Boolean(workspaceId),
    placeholderData: keepPreviousData,
  });
}

export function useAsset(id: string) {
  return useQuery({
    queryKey: assetKeys.detail(id),
    queryFn: () => getAsset(id),
    enabled: Boolean(id),
  });
}

export function useAssetHistory(id: string) {
  return useQuery({
    queryKey: assetKeys.history(id),
    queryFn: () => getAssetHistory(id),
    enabled: Boolean(id),
  });
}

export function useTaskAssets(taskId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: assetKeys.task(taskId ?? ""),
    queryFn: () => getTaskAssets(taskId ?? ""),
    enabled: enabled && Boolean(taskId),
  });
}

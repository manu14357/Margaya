import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  getTool,
  listContractorOptions,
  listTools,
  listToolsOut,
  type ToolQuery,
} from "@/fetchers/tool/tools";

// Under the Maintenance root, so MAINTENANCE_CHANGED (record type "tool")
// and every maintenance write refresh them (lib/workspace-realtime.ts).
export const toolKeys = {
  all: ["maintenance", "tools"] as const,
  list: (workspaceId: string, query: ToolQuery) =>
    ["maintenance", "tools", workspaceId, "list", query] as const,
  out: (workspaceId: string) =>
    ["maintenance", "tools", workspaceId, "out"] as const,
  detail: (id: string) => ["maintenance", "tools", "detail", id] as const,
};

export function useTools(workspaceId: string, query: ToolQuery) {
  return useQuery({
    queryKey: toolKeys.list(workspaceId, query),
    queryFn: () => listTools(workspaceId, query),
    enabled: Boolean(workspaceId),
    placeholderData: keepPreviousData,
  });
}

export function useToolsOut(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: toolKeys.out(workspaceId),
    queryFn: () => listToolsOut(workspaceId),
    enabled: Boolean(workspaceId) && enabled,
  });
}

export function useContractorOptions(
  workspaceId: string,
  q: string,
  enabled: boolean,
) {
  return useQuery({
    queryKey: ["maintenance", "tools", workspaceId, "contractors", q] as const,
    queryFn: () => listContractorOptions(workspaceId, q),
    enabled: Boolean(workspaceId) && enabled,
    placeholderData: keepPreviousData,
  });
}

export function useTool(id: string) {
  return useQuery({
    queryKey: toolKeys.detail(id),
    queryFn: () => getTool(id),
    enabled: Boolean(id),
  });
}

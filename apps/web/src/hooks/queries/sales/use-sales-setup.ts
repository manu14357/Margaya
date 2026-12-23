import { useQuery } from "@tanstack/react-query";
import {
  getSalesSettings,
  listReasons,
  listRules,
} from "@/fetchers/sales/setup";

// Keys start with ["sales", workspaceId], so the SALES_CHANGED hint refetches
// whatever is open.
export const salesKeys = {
  all: (workspaceId: string) => ["sales", workspaceId],
  settings: (workspaceId: string) => ["sales", workspaceId, "settings"],
  reasons: (workspaceId: string) => ["sales", workspaceId, "reasons"],
  rules: (workspaceId: string) => ["sales", workspaceId, "rules"],
};

/** Needs sales_quote:read and the Sales app: pass `enabled` elsewhere. */
export function useSalesSettings(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: salesKeys.settings(workspaceId),
    queryFn: () => getSalesSettings(workspaceId),
    enabled: enabled && Boolean(workspaceId),
  });
}

export function useSalesReasons(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: salesKeys.reasons(workspaceId),
    queryFn: () => listReasons(workspaceId),
    enabled: enabled && Boolean(workspaceId),
  });
}

export function useSalesRules(workspaceId: string) {
  return useQuery({
    queryKey: salesKeys.rules(workspaceId),
    queryFn: () => listRules(workspaceId),
    enabled: Boolean(workspaceId),
  });
}

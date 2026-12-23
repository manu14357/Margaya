import type { QueryClient } from "@tanstack/react-query";
import { plantSummaryQueryKey } from "@/hooks/queries/home/use-plant-summary";

// The plant dashboard follows every hint that can move one of its counts:
// work orders, machines and work centers, stock, NCRs, sales and purchase
// orders, and the apps being switched (a tile appears or goes). Called from
// lib/workspace-realtime.ts; the hints carry ids only.

const PLANT_HINTS: ReadonlySet<string> = new Set([
  "PRODUCTION_CHANGED",
  "MACHINES_CHANGED",
  "MAINTENANCE_CHANGED",
  "STOCK_CHANGED",
  "QUALITY_CHANGED",
  "SALES_CHANGED",
  "PURCHASING_CHANGED",
  "WORKSPACE_APPS_UPDATED",
  "WORKSPACE_UPDATED",
]);

export function invalidatePlantOnHint(
  queryClient: QueryClient,
  message: {
    type?: string;
    workspaceId?: string | null;
    recordType?: string | null;
  },
): void {
  // Record hints name what changed; any of them may move a count, and one
  // small refetch is cheaper than keeping a second list of record types.
  const relevant =
    (message.type !== undefined && PLANT_HINTS.has(message.type)) ||
    Boolean(message.recordType);
  if (!relevant) return;
  void queryClient.invalidateQueries({
    queryKey: message.workspaceId
      ? plantSummaryQueryKey(message.workspaceId)
      : ["plant-summary"],
  });
}

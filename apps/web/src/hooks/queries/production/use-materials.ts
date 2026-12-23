import { addDecimal } from "@margaya/apps";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  getItemDemand,
  getOrderMaterials,
  getOrderOutput,
  listDemand,
} from "@/fetchers/production/materials";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";

// Every key starts with ["production", workspaceId], the prefix a production
// hint refreshes.
export const materialKeys = {
  materials: (workspaceId: string, orderId: string) =>
    ["production", workspaceId, "order-materials", orderId] as const,
  output: (workspaceId: string, orderId: string) =>
    ["production", workspaceId, "order-output", orderId] as const,
  demand: (workspaceId: string) =>
    ["production", workspaceId, "demand"] as const,
};

export function useOrderMaterials(workspaceId: string, orderId: string) {
  return useQuery({
    queryKey: materialKeys.materials(workspaceId, orderId),
    queryFn: () => getOrderMaterials({ workspaceId, orderId }),
    enabled: Boolean(workspaceId && orderId),
  });
}

export function useOrderOutput(workspaceId: string, orderId: string) {
  return useQuery({
    queryKey: materialKeys.output(workspaceId, orderId),
    queryFn: () => getOrderOutput({ workspaceId, orderId }),
    enabled: Boolean(workspaceId && orderId),
  });
}

/** Production is on and this person may see its orders. */
function useSeesOrders(workspaceId: string) {
  const { isEnabled } = useWorkspaceApps(workspaceId);
  const { canReadWorkOrders } = useWorkspacePermission();
  return isEnabled("production") && canReadWorkOrders();
}

/** The orders that still need an item; nothing while Production is off. */
export function useItemDemand(workspaceId: string, itemId: string) {
  const enabled = useSeesOrders(workspaceId);
  return useQuery({
    queryKey: [...materialKeys.demand(workspaceId), itemId],
    queryFn: () => getItemDemand(workspaceId, itemId),
    enabled,
  });
}

/** The API takes 250 items at a time. */
const DEMAND_BATCH = 250;

/** What released orders still need, by item, for the rows of a stock list. */
export function useDemandOf(
  workspaceId: string,
  itemIds: readonly string[],
  siteId?: string,
): ReadonlyMap<string, string> {
  const sees = useSeesOrders(workspaceId);
  const { data } = useQuery({
    queryKey: [...materialKeys.demand(workspaceId), "list", itemIds],
    queryFn: async () => {
      const batches: string[][] = [];
      for (let i = 0; i < itemIds.length; i += DEMAND_BATCH) {
        batches.push(itemIds.slice(i, i + DEMAND_BATCH));
      }
      return (
        await Promise.all(batches.map((ids) => listDemand(workspaceId, ids)))
      ).flat();
    },
    enabled: sees && itemIds.length > 0,
    // The next page of rows keeps the figures already shown.
    placeholderData: keepPreviousData,
  });
  const needed = new Map<string, string>();
  for (const row of sees ? (data ?? []) : []) {
    if (siteId && row.siteId !== siteId) continue;
    needed.set(
      row.itemId,
      addDecimal(needed.get(row.itemId) ?? "0", row.quantity),
    );
  }
  return needed;
}

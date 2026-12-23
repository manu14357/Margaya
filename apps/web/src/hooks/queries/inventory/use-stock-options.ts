import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { listBinOptions, listItemOptions } from "@/fetchers/inventory/stock";

// What the stock pickers offer. Every key starts with ["inventory",
// workspaceId], the prefix a STOCK_CHANGED hint refreshes.

export function useStockItemOptions(
  workspaceId: string,
  input: { q?: string; siteId?: string },
  enabled: boolean,
) {
  const query = {
    ...(input.q ? { q: input.q } : {}),
    ...(input.siteId ? { siteId: input.siteId } : {}),
  };
  return useQuery({
    queryKey: ["inventory", workspaceId, "item-options", query],
    queryFn: () => listItemOptions(workspaceId, query),
    placeholderData: keepPreviousData,
    enabled,
  });
}

/** The label and unit of one chosen item, in any state. */
export function useStockItemOption(workspaceId: string, itemId: string | null) {
  return useQuery({
    queryKey: ["inventory", workspaceId, "item-options", { ids: itemId }],
    queryFn: async () =>
      (await listItemOptions(workspaceId, { ids: itemId ?? "" })).items[0] ??
      null,
    enabled: Boolean(itemId),
  });
}

export function useStockBinOptions(
  workspaceId: string,
  input: { q?: string; siteId?: string; itemId?: string },
  enabled: boolean,
) {
  const query = {
    ...(input.q ? { q: input.q } : {}),
    ...(input.siteId ? { siteId: input.siteId } : {}),
    ...(input.itemId ? { itemId: input.itemId } : {}),
  };
  return useQuery({
    queryKey: ["inventory", workspaceId, "bin-options", query],
    queryFn: () => listBinOptions(workspaceId, query),
    placeholderData: keepPreviousData,
    enabled,
  });
}

/** The label of one chosen location; with `itemId`, what it holds of it. */
export function useStockBinOption(
  workspaceId: string,
  binId: string | null,
  itemId?: string,
) {
  return useQuery({
    queryKey: [
      "inventory",
      workspaceId,
      "bin-options",
      { ids: binId, itemId: itemId ?? null },
    ],
    queryFn: async () =>
      (
        await listBinOptions(workspaceId, {
          ids: binId ?? "",
          ...(itemId ? { itemId } : {}),
        })
      ).bins[0] ?? null,
    enabled: Boolean(binId),
  });
}

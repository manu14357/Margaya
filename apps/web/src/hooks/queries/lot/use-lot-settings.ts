import { useQuery } from "@tanstack/react-query";
import {
  getItemLotSettings,
  getLotSettings,
  type ItemLotsQuery,
  listItemLots,
} from "@/fetchers/lot/settings";

// Every key starts with ["lots", workspaceId], the prefix a lot or a stock
// hint refreshes.

export const lotSettingsKeys = {
  settings: (workspaceId: string) => ["lots", workspaceId, "settings"] as const,
  item: (workspaceId: string, itemId: string) =>
    ["lots", workspaceId, "item-settings", itemId] as const,
  itemLots: (workspaceId: string, itemId: string, query: ItemLotsQuery) =>
    ["lots", workspaceId, "item-lots", itemId, query] as const,
};

export function useLotSettings(workspaceId: string) {
  return useQuery({
    queryKey: lotSettingsKeys.settings(workspaceId),
    queryFn: () => getLotSettings(workspaceId),
    enabled: Boolean(workspaceId),
  });
}

export function useItemLotSettings(
  workspaceId: string,
  itemId: string,
  enabled = true,
) {
  return useQuery({
    queryKey: lotSettingsKeys.item(workspaceId, itemId),
    queryFn: () => getItemLotSettings(workspaceId, itemId),
    enabled: enabled && Boolean(workspaceId && itemId),
  });
}

export function useItemLots(
  workspaceId: string,
  itemId: string,
  query: ItemLotsQuery,
  enabled = true,
) {
  return useQuery({
    queryKey: lotSettingsKeys.itemLots(workspaceId, itemId, query),
    queryFn: () => listItemLots(workspaceId, itemId, query),
    // The list stays while the search changes, never for another item.
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[3] === itemId ? previous : undefined,
    enabled: enabled && Boolean(workspaceId && itemId),
  });
}

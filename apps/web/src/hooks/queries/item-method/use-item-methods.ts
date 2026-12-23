import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  getItemBom,
  getItemCostRollup,
  getItemMethod,
  getItemMethodOptions,
  getItemWhereUsed,
  type ItemBomQuery,
  type ItemPickerQuery,
  listItemCostRollups,
  listItemMethods,
  searchItemsForMethod,
} from "@/fetchers/item-method/item-method";

// Every make-method key sits under ["items", workspaceId], the prefix the
// Items app's ITEMS_CHANGED hint invalidates (lib/workspace-realtime.ts), so
// another tab's or person's method change refreshes these screens too.
export const itemMethodKeys = {
  all: (workspaceId: string) => ["items", workspaceId, "methods"] as const,
  list: (workspaceId: string, itemId: string) =>
    ["items", workspaceId, "methods", "list", itemId] as const,
  detail: (workspaceId: string, methodId: string) =>
    ["items", workspaceId, "methods", "detail", methodId] as const,
  bom: (workspaceId: string, itemId: string, query: ItemBomQuery = {}) =>
    ["items", workspaceId, "methods", "bom", itemId, query] as const,
  usedIn: (workspaceId: string, itemId: string) =>
    ["items", workspaceId, "methods", "used-in", itemId] as const,
  options: (workspaceId: string) =>
    ["items", workspaceId, "methods", "options"] as const,
  rollups: (workspaceId: string, itemId: string) =>
    ["items", workspaceId, "methods", "rollups", itemId] as const,
  rollup: (workspaceId: string, rollupId: string) =>
    ["items", workspaceId, "methods", "rollup", rollupId] as const,
  picker: (workspaceId: string, query: ItemPickerQuery) =>
    ["items", workspaceId, "methods", "picker", query] as const,
};

export function useItemMethods(
  workspaceId: string,
  itemId: string,
  enabled = true,
) {
  return useQuery({
    queryKey: itemMethodKeys.list(workspaceId, itemId),
    queryFn: () => listItemMethods(itemId),
    enabled: enabled && Boolean(workspaceId && itemId),
  });
}

export function useItemMethod(
  workspaceId: string,
  methodId: string | null | undefined,
) {
  return useQuery({
    queryKey: itemMethodKeys.detail(workspaceId, methodId ?? ""),
    queryFn: () => getItemMethod(methodId ?? ""),
    enabled: Boolean(workspaceId && methodId),
  });
}

export function useItemBom(
  workspaceId: string,
  itemId: string,
  query: ItemBomQuery = {},
  enabled = true,
) {
  return useQuery({
    queryKey: itemMethodKeys.bom(workspaceId, itemId, query),
    queryFn: () => getItemBom(itemId, query),
    enabled: enabled && Boolean(workspaceId && itemId),
    placeholderData: keepPreviousData,
  });
}

export function useItemWhereUsed(
  workspaceId: string,
  itemId: string,
  enabled = true,
) {
  return useQuery({
    queryKey: itemMethodKeys.usedIn(workspaceId, itemId),
    queryFn: () => getItemWhereUsed(itemId),
    enabled: enabled && Boolean(workspaceId && itemId),
  });
}

export function useItemMethodOptions(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: itemMethodKeys.options(workspaceId),
    queryFn: () => getItemMethodOptions(workspaceId),
    enabled: enabled && Boolean(workspaceId),
    staleTime: 60_000,
  });
}

export function useItemCostRollups(
  workspaceId: string,
  itemId: string,
  enabled = true,
) {
  return useQuery({
    queryKey: itemMethodKeys.rollups(workspaceId, itemId),
    queryFn: () => listItemCostRollups(itemId),
    enabled: enabled && Boolean(workspaceId && itemId),
  });
}

export function useItemCostRollup(
  workspaceId: string,
  rollupId: string | null | undefined,
) {
  return useQuery({
    queryKey: itemMethodKeys.rollup(workspaceId, rollupId ?? ""),
    queryFn: () => getItemCostRollup(rollupId ?? ""),
    enabled: Boolean(workspaceId && rollupId),
  });
}

/** Items for the component and tool pickers, searched as the user types. */
export function useItemPicker(
  workspaceId: string,
  query: ItemPickerQuery,
  enabled = true,
) {
  return useQuery({
    queryKey: itemMethodKeys.picker(workspaceId, query),
    queryFn: () => searchItemsForMethod(workspaceId, query),
    enabled: enabled && Boolean(workspaceId),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
}

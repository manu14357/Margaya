import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  type ActionsQuery,
  checkDeliveryDate,
  type DeliveryQuery,
  type ForecastQuery,
  type GridQuery,
  getDemandForecast,
  getItemBuild,
  getItemPlanning,
  getOutboundSchedule,
  getPlannedOrders,
  getPlanningActions,
  getPlanningCell,
  getPlanningGrid,
  getPlanningRuns,
  getPlanningSettings,
} from "@/fetchers/planning/planning";

// Every key starts with ["mrp", workspaceId], the prefix a planning hint
// refreshes ("planning" is the project planning views' own root).
export const planningKeys = {
  all: (workspaceId: string) => ["mrp", workspaceId] as const,
  settings: (workspaceId: string) => ["mrp", workspaceId, "settings"] as const,
  runs: (workspaceId: string) => ["mrp", workspaceId, "runs"] as const,
  actions: (workspaceId: string) => ["mrp", workspaceId, "actions"] as const,
  planned: (workspaceId: string) => ["mrp", workspaceId, "planned"] as const,
};

/** While a run is going the list asks again now and then; a lost hint is covered. */
const WHILE_RUNNING_MS = 4_000;

export function usePlanningSettings(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: planningKeys.settings(workspaceId),
    queryFn: () => getPlanningSettings(workspaceId),
    enabled: Boolean(workspaceId) && enabled,
  });
}

export function useItemPlanning(
  workspaceId: string,
  itemId: string,
  siteId: string | null,
  enabled = true,
) {
  return useQuery({
    queryKey: [...planningKeys.all(workspaceId), "item", itemId, siteId],
    queryFn: () => getItemPlanning(workspaceId, itemId, siteId ?? ""),
    enabled: Boolean(workspaceId && itemId && siteId) && enabled,
  });
}

export function usePlanningRuns(workspaceId: string) {
  return useQuery({
    queryKey: planningKeys.runs(workspaceId),
    queryFn: () => getPlanningRuns(workspaceId),
    enabled: Boolean(workspaceId),
    refetchInterval: ({ state }) =>
      state.data?.running ? WHILE_RUNNING_MS : false,
  });
}

export function usePlanningActions(workspaceId: string, query: ActionsQuery) {
  return useQuery({
    queryKey: [...planningKeys.actions(workspaceId), query],
    queryFn: () => getPlanningActions(workspaceId, query),
    enabled: Boolean(workspaceId),
    placeholderData: keepPreviousData,
  });
}

export function usePlannedOrders(
  workspaceId: string,
  query: Parameters<typeof getPlannedOrders>[1],
) {
  return useQuery({
    queryKey: [...planningKeys.planned(workspaceId), query],
    queryFn: () => getPlannedOrders(workspaceId, query),
    enabled: Boolean(workspaceId),
    placeholderData: keepPreviousData,
  });
}

export function usePlanningGrid(workspaceId: string, query: GridQuery) {
  return useQuery({
    queryKey: [...planningKeys.all(workspaceId), "grid", query],
    queryFn: () => getPlanningGrid(workspaceId, query),
    enabled: Boolean(workspaceId),
    placeholderData: keepPreviousData,
  });
}

export function usePlanningCell(
  workspaceId: string,
  query: { itemId: string; siteId: string; week: string } | null,
) {
  return useQuery({
    queryKey: [...planningKeys.all(workspaceId), "cell", query],
    queryFn: () =>
      getPlanningCell(
        workspaceId,
        query ?? { itemId: "", siteId: "", week: "" },
      ),
    enabled: Boolean(workspaceId && query),
  });
}

export function useDemandForecast(workspaceId: string, query: ForecastQuery) {
  return useQuery({
    queryKey: [...planningKeys.all(workspaceId), "forecast", query],
    queryFn: () => getDemandForecast(workspaceId, query),
    enabled: Boolean(workspaceId),
    placeholderData: keepPreviousData,
  });
}

export function useItemBuild(
  workspaceId: string,
  itemId: string,
  query: { siteId?: string; quantity?: string; due?: string },
  enabled = true,
) {
  return useQuery({
    queryKey: [...planningKeys.all(workspaceId), "build", itemId, query],
    queryFn: () => getItemBuild(workspaceId, itemId, query),
    enabled: Boolean(workspaceId && itemId) && enabled,
    placeholderData: keepPreviousData,
  });
}

export function useDeliveryCheck(
  workspaceId: string,
  query: DeliveryQuery | null,
) {
  return useQuery({
    queryKey: [...planningKeys.all(workspaceId), "delivery", query],
    queryFn: () =>
      checkDeliveryDate(workspaceId, query ?? { itemId: "", quantity: "0" }),
    enabled: Boolean(workspaceId && query && Number(query.quantity) > 0),
    retry: false,
  });
}

export function useOutboundSchedule(
  workspaceId: string,
  query: { days?: string; siteId?: string },
  enabled = true,
) {
  return useQuery({
    queryKey: [...planningKeys.all(workspaceId), "outbound", query],
    queryFn: () => getOutboundSchedule(workspaceId, query),
    enabled: Boolean(workspaceId) && enabled,
    placeholderData: keepPreviousData,
  });
}

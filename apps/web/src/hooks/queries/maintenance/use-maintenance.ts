import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  getAssetMaintenanceSummary,
  getMaintenanceKpis,
  getMaintenanceOee,
  getMaintenanceScoreboard,
  getMaintenanceSettings,
  getOrder,
  getPlan,
  getTaskOrder,
  getWorkCenter,
  getWorkCenterSummary,
  type KpiQuery,
  listFailureModes,
  listOrders,
  listPlans,
  listProcesses,
  listWorkCenters,
  type OeeQuery,
  type OrderQuery,
  type PlanQuery,
  type ScoreboardQuery,
  type WorkCenterQuery,
} from "@/fetchers/maintenance/maintenance";

// Everything sits under one prefix, so any maintenance change refreshes
// every list with a single invalidation (orders change work-center down
// states, plans create orders, and so on).
export const maintenanceKeys = {
  all: ["maintenance"] as const,
  workCenters: (workspaceId: string, query: WorkCenterQuery) =>
    ["maintenance", "work-centers", workspaceId, query] as const,
  workCenter: (id: string) => ["maintenance", "work-center", id] as const,
  workCenterSummary: (id: string) =>
    ["maintenance", "work-center", id, "summary"] as const,
  assetSummary: (assetId: string) =>
    ["maintenance", "asset-summary", assetId] as const,
  processes: (workspaceId: string) =>
    ["maintenance", "processes", workspaceId] as const,
  failureModes: (workspaceId: string) =>
    ["maintenance", "failure-modes", workspaceId] as const,
  settings: (workspaceId: string) =>
    ["maintenance", "settings", workspaceId] as const,
  orders: (workspaceId: string, query: OrderQuery) =>
    ["maintenance", "orders", workspaceId, query] as const,
  order: (id: string) => ["maintenance", "order", id] as const,
  taskOrder: (taskId: string) => ["maintenance", "task", taskId] as const,
  plans: (workspaceId: string, query: PlanQuery) =>
    ["maintenance", "plans", workspaceId, query] as const,
  plan: (id: string) => ["maintenance", "plan", id] as const,
  kpis: (workspaceId: string, query: KpiQuery) =>
    ["maintenance", "kpis", workspaceId, query] as const,
  oee: (workspaceId: string, query: OeeQuery) =>
    ["maintenance", "oee", workspaceId, query] as const,
  scoreboard: (workspaceId: string, query: ScoreboardQuery) =>
    ["maintenance", "scoreboard", workspaceId, query] as const,
};

// No realtime hints for maintenance yet, and an order's status follows its
// task, which changes through task mutations that don't know about these
// keys: orders and KPIs refetch whenever a screen mounts, and the scoreboard
// and work-center states poll.
const LIVE_MS = 30_000;

export function useWorkCenters(
  workspaceId: string,
  query: WorkCenterQuery = {},
  enabled = true,
) {
  return useQuery({
    queryKey: maintenanceKeys.workCenters(workspaceId, query),
    queryFn: () => listWorkCenters(workspaceId, query),
    enabled: enabled && Boolean(workspaceId),
    placeholderData: keepPreviousData,
  });
}

export function useWorkCenter(id: string) {
  return useQuery({
    queryKey: maintenanceKeys.workCenter(id),
    queryFn: () => getWorkCenter(id),
    enabled: Boolean(id),
  });
}

export function useWorkCenterSummary(id: string, enabled = true) {
  return useQuery({
    queryKey: maintenanceKeys.workCenterSummary(id),
    queryFn: () => getWorkCenterSummary(id),
    enabled: enabled && Boolean(id),
  });
}

export function useAssetMaintenanceSummary(assetId: string, enabled = true) {
  return useQuery({
    queryKey: maintenanceKeys.assetSummary(assetId),
    queryFn: () => getAssetMaintenanceSummary(assetId),
    enabled: enabled && Boolean(assetId),
  });
}

export function useProcesses(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: maintenanceKeys.processes(workspaceId),
    queryFn: () => listProcesses(workspaceId),
    enabled: enabled && Boolean(workspaceId),
  });
}

export function useFailureModes(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: maintenanceKeys.failureModes(workspaceId),
    queryFn: () => listFailureModes(workspaceId),
    enabled: enabled && Boolean(workspaceId),
  });
}

export function useMaintenanceSettings(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: maintenanceKeys.settings(workspaceId),
    queryFn: () => getMaintenanceSettings(workspaceId),
    enabled: enabled && Boolean(workspaceId),
  });
}

export function useOrders(
  workspaceId: string,
  query: OrderQuery = {},
  enabled = true,
) {
  return useQuery({
    queryKey: maintenanceKeys.orders(workspaceId, query),
    queryFn: () => listOrders(workspaceId, query),
    enabled: enabled && Boolean(workspaceId),
    placeholderData: keepPreviousData,
    refetchOnMount: "always",
  });
}

export function useOrder(id: string) {
  return useQuery({
    queryKey: maintenanceKeys.order(id),
    queryFn: () => getOrder(id),
    enabled: Boolean(id),
    refetchOnMount: "always",
  });
}

export function useTaskOrder(taskId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: maintenanceKeys.taskOrder(taskId ?? ""),
    queryFn: () => getTaskOrder(taskId ?? ""),
    enabled: enabled && Boolean(taskId),
  });
}

export function usePlans(
  workspaceId: string,
  query: PlanQuery = {},
  enabled = true,
) {
  return useQuery({
    queryKey: maintenanceKeys.plans(workspaceId, query),
    queryFn: () => listPlans(workspaceId, query),
    enabled: enabled && Boolean(workspaceId),
    placeholderData: keepPreviousData,
  });
}

export function usePlan(id: string) {
  return useQuery({
    queryKey: maintenanceKeys.plan(id),
    queryFn: () => getPlan(id),
    enabled: Boolean(id),
  });
}

export function useMaintenanceKpis(workspaceId: string, query: KpiQuery = {}) {
  return useQuery({
    queryKey: maintenanceKeys.kpis(workspaceId, query),
    queryFn: () => getMaintenanceKpis(workspaceId, query),
    enabled: Boolean(workspaceId),
    placeholderData: keepPreviousData,
    refetchOnMount: "always",
  });
}

export function useMaintenanceOee(workspaceId: string, query: OeeQuery = {}) {
  return useQuery({
    queryKey: maintenanceKeys.oee(workspaceId, query),
    queryFn: () => getMaintenanceOee(workspaceId, query),
    enabled: Boolean(workspaceId),
    placeholderData: keepPreviousData,
    refetchOnMount: "always",
  });
}

export function useMaintenanceScoreboard(
  workspaceId: string,
  query: ScoreboardQuery = {},
) {
  return useQuery({
    queryKey: maintenanceKeys.scoreboard(workspaceId, query),
    queryFn: () => getMaintenanceScoreboard(workspaceId, query),
    enabled: Boolean(workspaceId),
    refetchInterval: LIVE_MS,
    refetchIntervalInBackground: true,
  });
}

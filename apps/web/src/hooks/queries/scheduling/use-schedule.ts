import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  getCapacity,
  getFloorSchedule,
  getOperationWhy,
  getPlan,
  getStaffing,
  type PlanQuery,
} from "@/fetchers/scheduling/schedule";

// Every key starts with ["scheduling", workspaceId], the prefix a schedule
// hint refreshes.
export const scheduleKeys = {
  all: (workspaceId: string) => ["scheduling", workspaceId] as const,
  plan: (workspaceId: string, query: PlanQuery) =>
    ["scheduling", workspaceId, "plan", query] as const,
  why: (workspaceId: string, operationId: string) =>
    ["scheduling", workspaceId, "why", operationId] as const,
  staffing: (workspaceId: string) =>
    ["scheduling", workspaceId, "staffing"] as const,
};

// A plan is made a few seconds after the last change. The hint says when it
// is there; asking again covers a hint that got lost.
const WHILE_PLANNING_MS = 5_000;

export function usePlan(workspaceId: string, query: PlanQuery, enabled = true) {
  return useQuery({
    queryKey: scheduleKeys.plan(workspaceId, query),
    queryFn: () => getPlan(workspaceId, query),
    enabled: Boolean(workspaceId) && enabled,
    placeholderData: keepPreviousData,
    // The plan moves with the clock: screens left open ask now and then.
    refetchOnMount: "always",
    refetchInterval: ({ state }) =>
      state.data?.planning ? WHILE_PLANNING_MS : 5 * 60_000,
  });
}

export function useOperationWhy(
  workspaceId: string,
  operationId: string | null,
) {
  return useQuery({
    queryKey: scheduleKeys.why(workspaceId, operationId ?? ""),
    queryFn: () => getOperationWhy(workspaceId, operationId ?? ""),
    enabled: Boolean(workspaceId && operationId),
    refetchOnMount: "always",
  });
}

export function useCapacity(
  workspaceId: string,
  query: { siteId?: string; from: string; weeks: string },
) {
  return useQuery({
    queryKey: [...scheduleKeys.all(workspaceId), "capacity", query],
    queryFn: () => getCapacity(workspaceId, query),
    enabled: Boolean(workspaceId),
    placeholderData: keepPreviousData,
    refetchOnMount: "always",
  });
}

export function useStaffing(
  workspaceId: string,
  query: { siteId?: string; from: string; to: string },
) {
  return useQuery({
    queryKey: [...scheduleKeys.staffing(workspaceId), query],
    queryFn: () => getStaffing(workspaceId, query),
    enabled: Boolean(workspaceId),
    placeholderData: keepPreviousData,
    refetchOnMount: "always",
  });
}

/** Screens on the floor stay open all day, so they ask again by themselves. */
export function useFloorSchedule(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: [...scheduleKeys.all(workspaceId), "floor"],
    queryFn: () => getFloorSchedule(workspaceId),
    enabled: Boolean(workspaceId) && enabled,
    refetchOnMount: "always",
    refetchInterval: 60_000,
  });
}

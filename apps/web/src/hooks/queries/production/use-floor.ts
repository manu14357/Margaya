import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  type FloorOperation,
  getFloorOperation,
  getFloorQueue,
  getFloorWorkCenters,
  getMyWork,
  getOrderStops,
  getUnitTraveler,
  listOperationModels,
  type QueueQuery,
} from "@/fetchers/production/floor";
import { learnServerTime } from "@/lib/production-floor";

// Every key starts with ["production", workspaceId], the prefix a production
// hint refreshes. Operations and one's own work of projects kept offline
// stay on the device (lib/offline-tasks/snapshots.ts reads these keys).
export const floorKeys = {
  all: (workspaceId: string) => ["production", workspaceId, "floor"] as const,
  queue: (workspaceId: string, query: QueueQuery) =>
    ["production", workspaceId, "floor", "queue", query] as const,
  mine: (workspaceId: string) =>
    ["production", workspaceId, "floor", "mine"] as const,
  workCenters: (workspaceId: string) =>
    ["production", workspaceId, "floor", "work-centers"] as const,
  operation: (workspaceId: string, operationId: string) =>
    ["production", workspaceId, "floor", "operation", operationId] as const,
  models: (workspaceId: string, operationId: string) =>
    ["production", workspaceId, "floor", "models", operationId] as const,
  stops: (workspaceId: string, orderId: string) =>
    ["production", workspaceId, "floor", "stops", orderId] as const,
  unit: (workspaceId: string, lotId: string) =>
    ["production", workspaceId, "floor", "unit", lotId] as const,
};

/** Cards of a queue; a station asks again now and then, as walls do. */
export function useFloorQueue(
  workspaceId: string,
  query: QueueQuery,
  enabled = true,
) {
  return useQuery({
    queryKey: floorKeys.queue(workspaceId, query),
    queryFn: () => getFloorQueue(workspaceId, query),
    enabled: Boolean(workspaceId) && enabled,
    placeholderData: keepPreviousData,
  });
}

export function useMyWork(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: floorKeys.mine(workspaceId),
    queryFn: async () => {
      const work = await getMyWork(workspaceId);
      learnServerTime(work.serverTime);
      return work;
    },
    enabled: Boolean(workspaceId) && enabled,
  });
}

export function useFloorWorkCenters(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: floorKeys.workCenters(workspaceId),
    queryFn: () => getFloorWorkCenters(workspaceId),
    enabled: Boolean(workspaceId) && enabled,
  });
}

export function useFloorOperation(workspaceId: string, operationId: string) {
  return useQuery<FloorOperation>({
    queryKey: floorKeys.operation(workspaceId, operationId),
    queryFn: async () => {
      const operation = await getFloorOperation({ workspaceId, operationId });
      learnServerTime(operation.serverTime);
      return operation;
    },
    enabled: Boolean(workspaceId && operationId),
  });
}

export function useOrderStops(workspaceId: string, orderId: string) {
  return useQuery({
    queryKey: floorKeys.stops(workspaceId, orderId),
    queryFn: () => getOrderStops(workspaceId, orderId),
    enabled: Boolean(workspaceId && orderId),
  });
}

export function useUnitTraveler(workspaceId: string, lotId: string) {
  return useQuery({
    queryKey: floorKeys.unit(workspaceId, lotId),
    queryFn: () => getUnitTraveler(workspaceId, lotId),
    enabled: Boolean(workspaceId && lotId),
  });
}

/** The models of what an operation makes; asked for when its tab opens. */
export function useOperationModels(
  workspaceId: string,
  operationId: string,
  enabled = true,
) {
  return useQuery({
    queryKey: floorKeys.models(workspaceId, operationId),
    queryFn: () => listOperationModels({ workspaceId, operationId }),
    enabled: Boolean(workspaceId && operationId) && enabled,
  });
}

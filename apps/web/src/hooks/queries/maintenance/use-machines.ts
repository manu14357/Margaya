import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  getMachineHistory,
  listMachines,
  listMachineTime,
  listMachineTimeOperations,
} from "@/fetchers/maintenance/machines";

// Under the maintenance prefix, so a maintenance change refreshes them too;
// a MACHINES_CHANGED hint refreshes `all` (lib/workspace-realtime.ts).
export const machineKeys = {
  all: (workspaceId: string) =>
    ["maintenance", "machines", workspaceId] as const,
  list: (workspaceId: string) =>
    ["maintenance", "machines", workspaceId, "list"] as const,
  history: (workspaceId: string, workCenterId: string, days: number) =>
    [
      "maintenance",
      "machines",
      workspaceId,
      "history",
      workCenterId,
      days,
    ] as const,
  time: (workspaceId: string, status: "open" | "decided") =>
    ["maintenance", "machines", workspaceId, "time", status] as const,
  operations: (workspaceId: string, timeId: string, q: string) =>
    ["maintenance", "machines", workspaceId, "operations", timeId, q] as const,
};

// Signs of life change no state, so nothing hints at them.
const LAST_SIGNAL_MS = 60_000;

export function useMachines(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: machineKeys.list(workspaceId),
    queryFn: () => listMachines(workspaceId),
    enabled: enabled && Boolean(workspaceId),
    refetchInterval: LAST_SIGNAL_MS,
  });
}

export function useMachineHistory(
  workspaceId: string,
  workCenterId: string,
  days: number,
) {
  return useQuery({
    queryKey: machineKeys.history(workspaceId, workCenterId, days),
    queryFn: () => getMachineHistory(workspaceId, workCenterId, days),
    placeholderData: keepPreviousData,
    refetchInterval: LAST_SIGNAL_MS,
  });
}

export function useMachineTime(
  workspaceId: string,
  status: "open" | "decided",
) {
  return useQuery({
    queryKey: machineKeys.time(workspaceId, status),
    queryFn: () => listMachineTime(workspaceId, status),
  });
}

export function useMachineTimeOperations(
  workspaceId: string,
  timeId: string | null,
  q: string,
) {
  return useQuery({
    queryKey: machineKeys.operations(workspaceId, timeId ?? "", q),
    queryFn: () => listMachineTimeOperations(workspaceId, timeId ?? "", q),
    enabled: timeId !== null,
    placeholderData: keepPreviousData,
  });
}

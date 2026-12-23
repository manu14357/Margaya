import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  assignMachineTime,
  type CreateMachineInput,
  createMachine,
  deleteMachine,
  dismissMachineTime,
  reopenMachineTime,
  replaceMachineKey,
  type UpdateMachineInput,
  updateMachine,
} from "@/fetchers/maintenance/machines";
import { machineKeys } from "@/hooks/queries/maintenance/use-machines";

function useRefresh(workspaceId: string) {
  const queryClient = useQueryClient();
  return () =>
    queryClient.invalidateQueries({ queryKey: machineKeys.all(workspaceId) });
}

/** Booked time shows on its order and on the floor, too. */
function useRefreshTime(workspaceId: string) {
  const queryClient = useQueryClient();
  const refresh = useRefresh(workspaceId);
  return () => {
    void queryClient.invalidateQueries({
      queryKey: ["production", workspaceId],
    });
    return refresh();
  };
}

/** The answer holds the key: it stays in the dialog, never in a cache. */
export function useCreateMachine(workspaceId: string) {
  const refresh = useRefresh(workspaceId);
  return useMutation({
    mutationFn: (input: CreateMachineInput) =>
      createMachine(workspaceId, input),
    onSuccess: refresh,
    gcTime: 0,
  });
}

export function useUpdateMachine(workspaceId: string) {
  const refresh = useRefreshTime(workspaceId);
  return useMutation({
    mutationFn: (input: { id: string; json: UpdateMachineInput }) =>
      updateMachine(workspaceId, input.id, input.json),
    onSuccess: refresh,
  });
}

export function useReplaceMachineKey(workspaceId: string) {
  const refresh = useRefresh(workspaceId);
  return useMutation({
    mutationFn: (id: string) => replaceMachineKey(workspaceId, id),
    onSuccess: refresh,
    gcTime: 0,
  });
}

export function useDeleteMachine(workspaceId: string) {
  const refresh = useRefresh(workspaceId);
  return useMutation({
    mutationFn: (id: string) => deleteMachine(workspaceId, id),
    onSuccess: refresh,
  });
}

export function useAssignMachineTime(workspaceId: string) {
  const refresh = useRefreshTime(workspaceId);
  return useMutation({
    mutationFn: (input: { id: string; operationId: string }) =>
      assignMachineTime(workspaceId, input.id, input.operationId),
    onSettled: refresh,
  });
}

export function useDismissMachineTime(workspaceId: string) {
  const refresh = useRefreshTime(workspaceId);
  return useMutation({
    mutationFn: (input: { id: string; reason: string }) =>
      dismissMachineTime(workspaceId, input.id, input.reason),
    onSettled: refresh,
  });
}

export function useReopenMachineTime(workspaceId: string) {
  const refresh = useRefreshTime(workspaceId);
  return useMutation({
    mutationFn: (id: string) => reopenMachineTime(workspaceId, id),
    onSettled: refresh,
  });
}

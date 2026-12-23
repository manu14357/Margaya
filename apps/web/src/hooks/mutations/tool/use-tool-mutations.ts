import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  type CheckOutInput,
  type CreateToolInput,
  checkInTool,
  checkOutTool,
  createTool,
  deleteTool,
  overrideToolLife,
  recordToolUses,
  resetToolLife,
  type UpdateToolInput,
  updateTool,
} from "@/fetchers/tool/tools";
import { toolKeys } from "@/hooks/queries/tool/use-tools";

// Each write refreshes every tool list and page; other people's screens
// follow through the MAINTENANCE_CHANGED hint.
function useRefresh() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: toolKeys.all });
}

export function useCreateTool(workspaceId: string) {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (input: CreateToolInput) => createTool(workspaceId, input),
    onSuccess: refresh,
  });
}

export function useUpdateTool() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateToolInput }) =>
      updateTool(id, input),
    onSuccess: refresh,
  });
}

export function useDeleteTool() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteTool(id),
    // The open page still reads the tool: asking for it again would show
    // "not found" before the page can leave.
    onSuccess: (_, id) => {
      void queryClient.invalidateQueries({
        queryKey: toolKeys.all,
        predicate: ({ queryKey }) =>
          !(queryKey[2] === "detail" && queryKey[3] === id),
      });
    },
  });
}

export function useCheckOutTool() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: CheckOutInput }) =>
      checkOutTool(id, input),
    onSuccess: refresh,
  });
}

export function useCheckInTool() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ id, note }: { id: string; note: string | null }) =>
      checkInTool(id, note),
    onSuccess: refresh,
  });
}

export function useRecordToolUses() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({
      id,
      quantity,
      note,
    }: {
      id: string;
      quantity: number;
      note: string | null;
    }) => recordToolUses(id, { quantity, note }),
    onSuccess: refresh,
  });
}

export function useResetToolLife() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ id, note }: { id: string; note: string | null }) =>
      resetToolLife(id, note),
    onSuccess: refresh,
  });
}

export function useOverrideToolLife() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      overrideToolLife(id, reason),
    onSuccess: refresh,
  });
}

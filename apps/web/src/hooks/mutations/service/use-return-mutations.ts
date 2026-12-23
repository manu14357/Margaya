import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  type Acknowledged,
  authorizeReturn,
  type CreateReturnInput,
  cancelReturn,
  createReturn,
  type DecideLineInput,
  decideReturnLine,
  deleteReturn,
  type ReceiveReturnInput,
  receiveReturn,
  type SendBackInput,
  sendReturnLineBack,
  stepReturn,
  type UpdateReturnInput,
  undoReturnDecision,
  updateReturn,
} from "@/fetchers/service/returns";
import { appRecordKeys } from "@/hooks/queries/app-record/use-app-record";
import { returnKeys } from "@/hooks/queries/service/use-returns";

/** A return also changes its units, makes jobs and moves stock and lots. */
function useReturnChanged(workspaceId: string) {
  const queryClient = useQueryClient();
  return () => {
    for (const queryKey of [
      ["service", workspaceId],
      ["inventory", workspaceId],
      ["lots", workspaceId],
      appRecordKeys.all,
    ]) {
      void queryClient.invalidateQueries({ queryKey });
    }
  };
}

export function useCreateReturn(workspaceId: string) {
  return useMutation({
    mutationFn: (input: CreateReturnInput) => createReturn(workspaceId, input),
    onSuccess: useReturnChanged(workspaceId),
  });
}

export function useReturnMutations(workspaceId: string, returnId: string) {
  const queryClient = useQueryClient();
  const changed = useReturnChanged(workspaceId);
  const ref = { workspaceId, returnId };
  // The answer is the return as it is now: the page shows it at once.
  const onSuccess = (row: unknown) => {
    queryClient.setQueryData(returnKeys.one(workspaceId, returnId), row);
    changed();
  };
  return {
    update: useMutation({
      mutationFn: (input: UpdateReturnInput) => updateReturn(ref, input),
      onSuccess,
    }),
    authorize: useMutation({
      mutationFn: (input: Acknowledged) => authorizeReturn(ref, input),
      onSuccess,
    }),
    step: useMutation({
      mutationFn: (step: "revise" | "close" | "reopen") =>
        stepReturn(ref, step),
      onSuccess,
    }),
    cancel: useMutation({
      mutationFn: (reason: string) => cancelReturn(ref, reason),
      onSuccess,
    }),
    receive: useMutation({
      mutationFn: (input: ReceiveReturnInput) => receiveReturn(ref, input),
      onSuccess,
    }),
    decide: useMutation({
      mutationFn: (call: { lineId: string; input: DecideLineInput }) =>
        decideReturnLine({ ...ref, lineId: call.lineId }, call.input),
      onSuccess,
    }),
    sendBack: useMutation({
      mutationFn: (call: { lineId: string; input: SendBackInput }) =>
        sendReturnLineBack({ ...ref, lineId: call.lineId }, call.input),
      onSuccess,
    }),
    undo: useMutation({
      mutationFn: (lineId: string) => undoReturnDecision({ ...ref, lineId }),
      onSuccess,
    }),
    remove: useMutation({
      mutationFn: () => deleteReturn(ref),
      onSuccess: changed,
    }),
  };
}
export type ReturnMutations = ReturnType<typeof useReturnMutations>;

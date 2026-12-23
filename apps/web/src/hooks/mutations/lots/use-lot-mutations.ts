import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  acceptLot,
  holdLot,
  type LotReasonInput,
  type MergeLotsInput,
  mergeLots,
  rejectLot,
  releaseLotHold,
  type SplitLotInput,
  splitLot,
  type UpdateLotInput,
  updateLot,
} from "@/fetchers/lots/lots";
import {
  type CloseRecallInput,
  closeRecall,
  holdRecallLots,
  lookAgain,
  type OpenRecallInput,
  openRecall,
  reopenRecall,
  type UpdateRecallInput,
  updateRecall,
} from "@/fetchers/lots/recalls";
import { appRecordKeys } from "@/hooks/queries/app-record/use-app-record";
import { lotKeys } from "@/hooks/queries/lots/use-lots";

/**
 * A lot's status shows on its page, in lists, in traces and wherever stock
 * is listed, and every change writes history: all of it follows.
 */
function useLotsChanged(workspaceId: string) {
  const queryClient = useQueryClient();
  return () => {
    for (const queryKey of [
      ["lots", workspaceId],
      ["inventory", workspaceId],
      appRecordKeys.all,
    ]) {
      void queryClient.invalidateQueries({ queryKey });
    }
  };
}

/** The answer is the record as it is now: the page shows it at once. */
function useAnswered(workspaceId: string, queryKey: readonly unknown[]) {
  const queryClient = useQueryClient();
  const changed = useLotsChanged(workspaceId);
  return (record: unknown) => {
    queryClient.setQueryData(queryKey, record);
    changed();
  };
}

export function useLotMutations(workspaceId: string, lotId: string) {
  const onSuccess = useAnswered(workspaceId, lotKeys.one(workspaceId, lotId));
  const ref = { workspaceId, lotId };
  return {
    update: useMutation({
      mutationFn: (input: UpdateLotInput) => updateLot(ref, input),
      onSuccess,
    }),
    hold: useMutation({
      mutationFn: (input: LotReasonInput) => holdLot(ref, input),
      onSuccess,
    }),
    release: useMutation({
      mutationFn: (input: { holdId: string; note: string | null }) =>
        releaseLotHold(ref, input.holdId, input.note),
      onSuccess,
    }),
    reject: useMutation({
      mutationFn: (input: LotReasonInput) => rejectLot(ref, input),
      onSuccess,
    }),
    accept: useMutation({
      mutationFn: (input: LotReasonInput) => acceptLot(ref, input),
      onSuccess,
    }),
    split: useMutation({
      mutationFn: (input: SplitLotInput) => splitLot(ref, input),
      onSuccess: useLotsChanged(workspaceId),
    }),
    merge: useMutation({
      mutationFn: (input: MergeLotsInput) => mergeLots(ref, input),
      onSuccess,
    }),
  };
}

export function useOpenRecall(workspaceId: string) {
  return useMutation({
    mutationFn: (input: OpenRecallInput) => openRecall(workspaceId, input),
    onSuccess: useLotsChanged(workspaceId),
  });
}

export function useRecallMutations(workspaceId: string, recallId: string) {
  const changed = useLotsChanged(workspaceId);
  const onSuccess = useAnswered(
    workspaceId,
    lotKeys.recall(workspaceId, recallId),
  );
  const ref = { workspaceId, recallId };
  return {
    update: useMutation({
      mutationFn: (input: UpdateRecallInput) => updateRecall(ref, input),
      onSuccess,
    }),
    lookAgain: useMutation({
      mutationFn: () => lookAgain(ref),
      onSuccess: changed,
    }),
    hold: useMutation({
      mutationFn: () => holdRecallLots(ref),
      onSuccess: changed,
    }),
    close: useMutation({
      mutationFn: (input: CloseRecallInput) => closeRecall(ref, input),
      onSuccess,
    }),
    reopen: useMutation({ mutationFn: () => reopenRecall(ref), onSuccess }),
  };
}

export type LotMutations = ReturnType<typeof useLotMutations>;
export type RecallMutations = ReturnType<typeof useRecallMutations>;

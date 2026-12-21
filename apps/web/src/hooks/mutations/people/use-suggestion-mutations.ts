import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  answerSuggestion,
  closeSuggestion,
  createSuggestion,
  reopenSuggestion,
  type SuggestionAnswerInput,
  type SuggestionInput,
  type SuggestionTaskInput,
  suggestionToTask,
  withdrawSuggestion,
} from "@/fetchers/people/suggestions";

function useRefresh(workspaceId: string) {
  const queryClient = useQueryClient();
  return () =>
    void queryClient.invalidateQueries({ queryKey: ["people", workspaceId] });
}

export function useCreateSuggestion(workspaceId: string) {
  return useMutation({
    mutationFn: (input: SuggestionInput) =>
      createSuggestion(workspaceId, input),
    onSuccess: useRefresh(workspaceId),
  });
}

export function useSuggestionMutations(workspaceId: string) {
  const onSuccess = useRefresh(workspaceId);
  const ref = (suggestionId: string) => ({ workspaceId, suggestionId });
  return {
    answer: useMutation({
      mutationFn: ({
        suggestionId,
        ...input
      }: SuggestionAnswerInput & { suggestionId: string }) =>
        answerSuggestion(ref(suggestionId), input),
      onSuccess,
    }),
    close: useMutation({
      mutationFn: (suggestionId: string) => closeSuggestion(ref(suggestionId)),
      onSuccess,
    }),
    reopen: useMutation({
      mutationFn: (suggestionId: string) => reopenSuggestion(ref(suggestionId)),
      onSuccess,
    }),
    toTask: useMutation({
      mutationFn: ({
        suggestionId,
        ...input
      }: SuggestionTaskInput & { suggestionId: string }) =>
        suggestionToTask(ref(suggestionId), input),
      onSuccess,
      // The new task shows on its board and in lists.
      meta: { refreshTaskQueries: true },
    }),
    withdraw: useMutation({
      mutationFn: (suggestionId: string) =>
        withdrawSuggestion(ref(suggestionId)),
      onSuccess,
    }),
  };
}

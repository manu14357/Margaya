import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  type UpdateNumberSequenceInput,
  updateNumberSequence,
} from "@/fetchers/numbering/numbering";
import { numberingKeys } from "@/hooks/queries/numbering/use-numbering";

export function useUpdateNumberSequence(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { key: string; update: UpdateNumberSequenceInput }) =>
      updateNumberSequence(workspaceId, input.key, input.update),
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: numberingKeys.all(workspaceId),
      }),
  });
}

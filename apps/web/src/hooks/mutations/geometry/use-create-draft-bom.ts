import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  type CreateDraftBomInput,
  createDraftBom,
} from "@/fetchers/geometry/geometry";
import { itemKeys } from "@/hooks/queries/item/use-items";

/** A new method, and maybe new items: every Items screen may change. */
export function useCreateDraftBom(workspaceId: string, modelId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateDraftBomInput) => createDraftBom(modelId, body),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: itemKeys.all(workspaceId) }),
  });
}

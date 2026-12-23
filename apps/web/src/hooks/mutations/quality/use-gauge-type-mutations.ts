import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  createGaugeType,
  updateGaugeType,
} from "@/fetchers/quality/gauge-types";
import { qualityKeys } from "@/hooks/queries/quality/use-quality";

// A renamed type shows on every gauge: refresh all Quality queries.

export function useCreateGaugeType(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => createGaugeType(workspaceId, name),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: qualityKeys.all(workspaceId) }),
  });
}

export function useUpdateGaugeType(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      typeId: string;
      name?: string;
      archived?: boolean;
    }) =>
      updateGaugeType(input.typeId, {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.archived !== undefined ? { archived: input.archived } : {}),
      }),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: qualityKeys.all(workspaceId) }),
  });
}

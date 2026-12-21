import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  checkImplementationStep,
  getImplementationHub,
} from "@/fetchers/implementation/implementation";

export const implementationKeys = {
  hub: (workspaceId: string) => ["implementation", workspaceId] as const,
};

export function useImplementationHub(workspaceId: string | undefined) {
  return useQuery({
    queryKey: implementationKeys.hub(workspaceId ?? ""),
    queryFn: () => getImplementationHub(workspaceId ?? ""),
    enabled: Boolean(workspaceId),
    // Tasks and pages tick steps without a workspace hint, so the page
    // checks again each time it opens.
    refetchOnMount: "always",
  });
}

export function useCheckImplementationStep(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      stepKey: "reviewRoles" | "trainPeople" | "goLive";
      done: boolean;
    }) => checkImplementationStep(workspaceId, input.stepKey, input.done),
    onSuccess: (hub) =>
      queryClient.setQueryData(implementationKeys.hub(workspaceId), hub),
  });
}

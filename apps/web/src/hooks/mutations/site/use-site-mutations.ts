import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  type CreateSiteInput,
  createSite,
  deleteSite,
  type UpdateSiteInput,
  updateSite,
} from "@/fetchers/site/site";
import { siteKeys } from "@/hooks/queries/site/use-sites";

function useInvalidateSites(workspaceId: string) {
  const queryClient = useQueryClient();
  return () =>
    queryClient.invalidateQueries({ queryKey: siteKeys.all(workspaceId) });
}

export function useCreateSite(workspaceId: string) {
  const invalidate = useInvalidateSites(workspaceId);
  return useMutation({
    mutationFn: (input: CreateSiteInput) => createSite(workspaceId, input),
    onSuccess: invalidate,
  });
}

export function useUpdateSite(workspaceId: string) {
  const invalidate = useInvalidateSites(workspaceId);
  return useMutation({
    mutationFn: (input: { siteId: string; json: UpdateSiteInput }) =>
      updateSite(input.siteId, input.json),
    onSuccess: invalidate,
  });
}

export function useDeleteSite(workspaceId: string) {
  const invalidate = useInvalidateSites(workspaceId);
  return useMutation({
    mutationFn: (siteId: string) => deleteSite(siteId),
    onSuccess: invalidate,
  });
}

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  type CreateShareLinkInput,
  createShareLink,
  listShareLinks,
  revokeShareLink,
  type SharedRecord,
} from "@/fetchers/purchasing/share-links";

export function useShareLinks(
  workspaceId: string,
  record: SharedRecord,
  enabled: boolean,
) {
  return useQuery({
    queryKey: [
      "purchasing",
      workspaceId,
      "share-links",
      record.recordType,
      record.recordId,
    ],
    queryFn: () => listShareLinks(workspaceId, record),
    enabled: enabled && Boolean(workspaceId && record.recordId),
  });
}

/** A new link can move a quote to "requested", so the module refetches. */
export function useCreateShareLink(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateShareLinkInput) =>
      createShareLink(workspaceId, input),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ["purchasing", workspaceId] }),
  });
}

export function useRevokeShareLink(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (linkId: string) => revokeShareLink(workspaceId, linkId),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: ["purchasing", workspaceId] }),
  });
}

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createGroup,
  deleteGroup,
  listGroups,
  renameGroup,
  setGroupMembers,
} from "@/fetchers/workspace-group/groups";

export const groupKeys = {
  all: (workspaceId: string) => ["groups", workspaceId] as const,
};

/** The workspace's groups, each with the members still in the workspace. */
export function useGroups(workspaceId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: groupKeys.all(workspaceId ?? ""),
    queryFn: () => listGroups(workspaceId ?? ""),
    enabled: Boolean(workspaceId) && enabled,
  });
}

function useInvalidateGroups(workspaceId: string) {
  const queryClient = useQueryClient();
  return () =>
    queryClient.invalidateQueries({ queryKey: groupKeys.all(workspaceId) });
}

export function useCreateGroup(workspaceId: string) {
  const invalidate = useInvalidateGroups(workspaceId);
  return useMutation({
    mutationFn: (input: { name: string; memberIds?: string[] }) =>
      createGroup(workspaceId, input),
    onSuccess: invalidate,
  });
}

export function useRenameGroup(workspaceId: string) {
  const invalidate = useInvalidateGroups(workspaceId);
  return useMutation({
    mutationFn: (input: { groupId: string; name: string }) =>
      renameGroup(workspaceId, input.groupId, input.name),
    onSuccess: invalidate,
  });
}

export function useSetGroupMembers(workspaceId: string) {
  const invalidate = useInvalidateGroups(workspaceId);
  return useMutation({
    mutationFn: (input: { groupId: string; memberIds: string[] }) =>
      setGroupMembers(workspaceId, input.groupId, input.memberIds),
    onSuccess: invalidate,
  });
}

export function useDeleteGroup(workspaceId: string) {
  const invalidate = useInvalidateGroups(workspaceId);
  return useMutation({
    mutationFn: (groupId: string) => deleteGroup(workspaceId, groupId),
    onSuccess: invalidate,
  });
}

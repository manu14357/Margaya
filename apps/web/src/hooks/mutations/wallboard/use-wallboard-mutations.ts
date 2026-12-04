import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  createWallboard,
  deleteWallboard,
  revokeWallboardLink,
  rotateWallboardLink,
  updateWallboard,
} from "@/fetchers/wallboard/wallboards";
import { wallboardKeys } from "@/hooks/queries/wallboard/use-wallboards";

// Wallboards are project settings that only their managers see; other
// screens poll the API themselves, so refreshing the list is the whole
// cache story.

function useInvalidate(projectId: string) {
  const queryClient = useQueryClient();
  return () =>
    queryClient.invalidateQueries({ queryKey: wallboardKeys.list(projectId) });
}

export function useCreateWallboard(projectId: string) {
  const invalidate = useInvalidate(projectId);
  return useMutation({
    mutationFn: createWallboard,
    meta: { refreshTaskQueries: false },
    onSuccess: () => invalidate(),
  });
}

export function useUpdateWallboard(projectId: string) {
  const invalidate = useInvalidate(projectId);
  return useMutation({
    mutationFn: updateWallboard,
    meta: { refreshTaskQueries: false },
    onSuccess: () => invalidate(),
  });
}

export function useDeleteWallboard(projectId: string) {
  const invalidate = useInvalidate(projectId);
  return useMutation({
    mutationFn: deleteWallboard,
    meta: { refreshTaskQueries: false },
    onSuccess: () => invalidate(),
  });
}

export function useRotateWallboardLink(projectId: string) {
  const invalidate = useInvalidate(projectId);
  return useMutation({
    mutationFn: rotateWallboardLink,
    meta: { refreshTaskQueries: false },
    onSuccess: () => invalidate(),
  });
}

export function useRevokeWallboardLink(projectId: string) {
  const invalidate = useInvalidate(projectId);
  return useMutation({
    mutationFn: revokeWallboardLink,
    meta: { refreshTaskQueries: false },
    onSuccess: () => invalidate(),
  });
}

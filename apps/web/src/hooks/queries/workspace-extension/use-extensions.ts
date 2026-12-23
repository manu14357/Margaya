import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createExtension,
  deleteExtension,
  type ExtensionInput,
  type ExtensionPlacement,
  listAvailableExtensions,
  listExtensions,
  rotateExtensionSecret,
  updateExtension,
} from "@/fetchers/workspace-extension/extensions";

export const extensionKeys = {
  all: (workspaceId: string) => ["extensions", workspaceId] as const,
  manage: (workspaceId: string) =>
    ["extensions", workspaceId, "manage"] as const,
  available: (workspaceId: string, placement: ExtensionPlacement) =>
    ["extensions", workspaceId, "available", placement] as const,
};

/** Every extension, for Settings → Extensions (admins). */
export function useExtensions(workspaceId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: extensionKeys.manage(workspaceId ?? ""),
    queryFn: () => listExtensions(workspaceId ?? ""),
    enabled: Boolean(workspaceId) && enabled,
  });
}

/** The extensions I may open at one placement. */
export function useAvailableExtensions(
  workspaceId: string | undefined,
  placement: ExtensionPlacement,
  enabled = true,
) {
  return useQuery({
    queryKey: extensionKeys.available(workspaceId ?? "", placement),
    queryFn: () => listAvailableExtensions(workspaceId ?? "", placement),
    enabled: Boolean(workspaceId) && enabled,
    staleTime: 60_000,
  });
}

function useInvalidateExtensions(workspaceId: string) {
  const queryClient = useQueryClient();
  return () =>
    queryClient.invalidateQueries({ queryKey: extensionKeys.all(workspaceId) });
}

export function useCreateExtension(workspaceId: string) {
  const invalidate = useInvalidateExtensions(workspaceId);
  return useMutation({
    mutationFn: (input: ExtensionInput) => createExtension(workspaceId, input),
    onSuccess: invalidate,
  });
}

export function useUpdateExtension(workspaceId: string) {
  const invalidate = useInvalidateExtensions(workspaceId);
  return useMutation({
    mutationFn: (input: {
      extensionId: string;
      json: Partial<ExtensionInput> & { enabled?: boolean };
    }) => updateExtension(workspaceId, input.extensionId, input.json),
    onSuccess: invalidate,
  });
}

export function useRotateExtensionSecret(workspaceId: string) {
  const invalidate = useInvalidateExtensions(workspaceId);
  return useMutation({
    mutationFn: (extensionId: string) =>
      rotateExtensionSecret(workspaceId, extensionId),
    onSuccess: invalidate,
  });
}

export function useDeleteExtension(workspaceId: string) {
  const invalidate = useInvalidateExtensions(workspaceId);
  return useMutation({
    mutationFn: (extensionId: string) =>
      deleteExtension(workspaceId, extensionId),
    onSuccess: invalidate,
  });
}

/**
 * Whether the project "Apps" tab shows: the workspace has project-tab
 * extensions I may open. Guests never ask (they can't open extensions).
 */
export function useHasProjectExtensions(
  workspaceId: string | undefined,
  enabled: boolean,
) {
  const available = useAvailableExtensions(workspaceId, "project_tab", enabled);
  return enabled && (available.data?.length ?? 0) > 0;
}

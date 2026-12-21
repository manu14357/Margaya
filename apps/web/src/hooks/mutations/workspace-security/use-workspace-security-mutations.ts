import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  addWorkspaceDomain,
  createOAuthApp,
  deleteOAuthApp,
  removeWorkspaceDomain,
  rotateOAuthAppSecret,
  updateOAuthApp,
  updateWorkspaceDomain,
  updateWorkspaceSecurity,
  verifyWorkspaceDomain,
} from "@/fetchers/workspace-security/workspace-security";
import { workspaceSecurityKeys } from "@/hooks/queries/workspace-security/workspace-security-keys";

// This tab refreshes itself; the realtime hint refreshes other tabs.

export function useUpdateIdleLock(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (minutes: number | null) =>
      updateWorkspaceSecurity(workspaceId, minutes),
    onSuccess: (data) => {
      queryClient.setQueryData(
        workspaceSecurityKeys.settings(workspaceId),
        data,
      );
    },
  });
}

function useDomainMutation<T>(
  workspaceId: string,
  run: (input: T) => Promise<unknown>,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: workspaceSecurityKeys.domains(workspaceId),
      }),
  });
}

export function useAddDomain(workspaceId: string) {
  return useDomainMutation(workspaceId, (domain: string) =>
    addWorkspaceDomain(workspaceId, domain),
  );
}

export function useVerifyDomain(workspaceId: string) {
  return useDomainMutation(workspaceId, (domainId: string) =>
    verifyWorkspaceDomain(workspaceId, domainId),
  );
}

export function useUpdateDomain(workspaceId: string) {
  return useDomainMutation(
    workspaceId,
    (input: {
      domainId: string;
      autoJoin?: boolean;
      joinRole?: "member" | "viewer";
    }) => {
      const { domainId, ...json } = input;
      return updateWorkspaceDomain(workspaceId, domainId, json);
    },
  );
}

export function useRemoveDomain(workspaceId: string) {
  return useDomainMutation(workspaceId, (domainId: string) =>
    removeWorkspaceDomain(workspaceId, domainId),
  );
}

function useAppMutation<T, R>(
  workspaceId: string,
  run: (input: T) => Promise<R>,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: workspaceSecurityKeys.oauthApps(workspaceId),
      }),
  });
}

export function useCreateOAuthApp(workspaceId: string) {
  return useAppMutation(
    workspaceId,
    (input: { name: string; redirectUris: string[]; allowWrite: boolean }) =>
      createOAuthApp(workspaceId, input),
  );
}

export function useUpdateOAuthApp(workspaceId: string) {
  return useAppMutation(
    workspaceId,
    (input: {
      appId: string;
      name?: string;
      redirectUris?: string[];
      allowWrite?: boolean;
      enabled?: boolean;
    }) => {
      const { appId, ...json } = input;
      return updateOAuthApp(workspaceId, appId, json);
    },
  );
}

export function useRotateOAuthAppSecret(workspaceId: string) {
  return useAppMutation(workspaceId, (appId: string) =>
    rotateOAuthAppSecret(workspaceId, appId),
  );
}

export function useDeleteOAuthApp(workspaceId: string) {
  return useAppMutation(workspaceId, (appId: string) =>
    deleteOAuthApp(workspaceId, appId),
  );
}

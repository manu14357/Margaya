import { useQuery } from "@tanstack/react-query";
import {
  getOAuthApps,
  getWorkspaceDomains,
  getWorkspaceSecurity,
} from "@/fetchers/workspace-security/workspace-security";
import { workspaceSecurityKeys } from "./workspace-security-keys";

/** The idle lock of a workspace; every member reads it. */
export function useWorkspaceSecurity(workspaceId: string | null | undefined) {
  return useQuery({
    queryKey: workspaceSecurityKeys.settings(workspaceId ?? ""),
    queryFn: () => getWorkspaceSecurity(workspaceId as string),
    enabled: Boolean(workspaceId),
    staleTime: 5 * 60_000,
  });
}

/** Email domains (admins only). */
export function useWorkspaceDomains(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: workspaceSecurityKeys.domains(workspaceId),
    queryFn: () => getWorkspaceDomains(workspaceId),
    enabled: enabled && Boolean(workspaceId),
  });
}

/** OAuth apps (admins only). */
export function useOAuthApps(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: workspaceSecurityKeys.oauthApps(workspaceId),
    queryFn: () => getOAuthApps(workspaceId),
    enabled: enabled && Boolean(workspaceId),
  });
}

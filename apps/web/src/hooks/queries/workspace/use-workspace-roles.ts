import { useQuery } from "@tanstack/react-query";
import { AUTH_READ, authClient } from "@/lib/auth-client";
import { useSharedDeviceMode } from "@/lib/shared-device";
import { workspaceWideRead } from "@/lib/workspace-wide-read";

export type WorkspaceRole = {
  id: string;
  workspaceId: string;
  role: string;
  permission: Record<string, string[]>;
  createdAt: Date | string;
  updatedAt?: Date | string | null;
};

function parsePermission(raw: unknown): Record<string, string[]> {
  if (raw && typeof raw === "object") {
    return raw as Record<string, string[]>;
  }
  if (typeof raw !== "string") {
    return {};
  }
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      return parsed as Record<string, string[]>;
    }
    return {};
  } catch {
    return {};
  }
}

function useWorkspaceRoles(workspaceId: string | undefined) {
  // A shared device never lists roles (the API refuses it there); callers
  // fall back to the built-in roles.
  const onDevice = useSharedDeviceMode();
  return useQuery<WorkspaceRole[]>({
    queryKey: ["workspace-roles", workspaceId],
    enabled: !!workspaceId && !onDevice,
    queryFn: async ({ client }) => {
      if (!workspaceId) return [];
      const read = async () => {
        const result = await authClient.organization.listRoles({
          query: { organizationId: workspaceId },
          fetchOptions: AUTH_READ,
        });
        if (result.error) throw new Error(result.error.message);
        return (result.data ?? []).map((r) => ({
          id: r.id,
          workspaceId: r.organizationId,
          role: r.role,
          permission: parsePermission(r.permission),
          createdAt: r.createdAt,
          updatedAt: r.updatedAt,
        }));
      };
      return workspaceWideRead(client, workspaceId, read, []);
    },
  });
}

export default useWorkspaceRoles;

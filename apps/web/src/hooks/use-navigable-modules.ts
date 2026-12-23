import { useMemo } from "react";
import { useMyWorkspacePermissions } from "@/hooks/queries/workspace/use-my-workspace-permissions";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { navigableApps } from "@/lib/workspace-apps";

/**
 * The modules the sidebar may show: on for the workspace, shipped, and
 * readable by me. Empty while either answer loads, so a module never
 * flashes in and out of the rail.
 */
export function useNavigableModules(
  workspaceId: string | undefined,
): ReadonlySet<string> {
  const { enabledKeys } = useWorkspaceApps(workspaceId);
  const { data: mine } = useMyWorkspacePermissions();
  const permissions = mine?.permissions;
  return useMemo(
    () =>
      permissions
        ? new Set(navigableApps(enabledKeys, permissions).map((app) => app.key))
        : new Set<string>(),
    [enabledKeys, permissions],
  );
}

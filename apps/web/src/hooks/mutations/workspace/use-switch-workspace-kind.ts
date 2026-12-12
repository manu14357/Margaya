import type { WorkspaceKind } from "@margaya/apps";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { switchWorkspaceKind } from "@/fetchers/workspace/workspace-kind";
import { authClient } from "@/lib/auth-client";

/**
 * Switches the workspace type. This tab refreshes at once; every other
 * member's tabs follow through the workspace hints.
 */
export function useSwitchWorkspaceKind(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (kind: WorkspaceKind) => switchWorkspaceKind(workspaceId, kind),
    onSuccess: () => {
      authClient.$store.notify("$listOrg");
      authClient.$store.notify("$activeOrgSignal");
      void queryClient.invalidateQueries({
        queryKey: ["workspace-apps", workspaceId],
      });
      void queryClient.invalidateQueries({
        queryKey: ["workspace-settings", workspaceId],
      });
      void queryClient.invalidateQueries({ queryKey: ["workspace", "full"] });
      void queryClient.invalidateQueries({
        queryKey: ["plant-summary", workspaceId],
      });
    },
  });
}

export default useSwitchWorkspaceKind;

import { useNavigate } from "@tanstack/react-router";
import { useCallback } from "react";
import { shortcuts } from "@/constants/shortcuts";
import useActiveWorkspace from "@/hooks/queries/workspace/use-active-workspace";
import { useRegisterShortcuts } from "@/hooks/use-keyboard-shortcuts";
import { useSharedDeviceMode } from "@/lib/shared-device";

/**
 * The bell's keys ("n i", "n o") while a crowded top bar has no room for the
 * bell, which registers them itself: both open the inbox. Without this they
 * did nothing on project pages in a small window.
 */
export function InboxShortcuts() {
  const navigate = useNavigate();
  const { data: workspace } = useActiveWorkspace();
  const onDevice = useSharedDeviceMode();
  const workspaceId = workspace?.id;
  const openInbox = useCallback(() => {
    if (!workspaceId || onDevice) return;
    void navigate({
      to: "/dashboard/workspace/$workspaceId/inbox",
      params: { workspaceId },
    });
  }, [navigate, onDevice, workspaceId]);

  useRegisterShortcuts({
    sequentialShortcuts: {
      [shortcuts.notification.prefix]: {
        [shortcuts.notification.open]: openInbox,
        [shortcuts.notification.inbox]: openInbox,
      },
    },
  });
  return null;
}

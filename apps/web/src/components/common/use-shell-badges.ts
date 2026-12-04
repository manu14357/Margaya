import { useTranslation } from "react-i18next";
import useInboxCounts from "@/hooks/queries/notification/use-inbox-counts";
import useActiveWorkspace from "@/hooks/queries/workspace/use-active-workspace";
import { useSharedDeviceMode } from "@/lib/shared-device";

/** The rail and tab bar's Inbox badge: unread items in the Inbox view. */
export function useInboxBadge() {
  const { t } = useTranslation();
  const { data: workspace } = useActiveWorkspace();
  // A shared device has no Inbox (notifications are personal).
  const onDevice = useSharedDeviceMode();
  const { data: counts } = useInboxCounts(onDevice ? undefined : workspace?.id);
  const count = counts?.unread ?? 0;
  return {
    count,
    label: t("navigation:shell.unreadAria", { count }),
  };
}

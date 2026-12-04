import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import {
  SettingsGroup,
  SettingsGroupMessage,
  SettingsPage,
} from "@/components/settings-layout";
import SharedDevicesSettings from "@/components/shared-device/shared-devices-settings";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/settings/workspace/shared-devices",
)({
  component: RouteComponent,
});

/** Settings → Workspace → Shared devices (workspace:manage_settings). */
function RouteComponent() {
  const { t } = useTranslation();
  const { workspace, canManageWebhooks, isCheckingPermissions } =
    useWorkspacePermission();
  // canManageWebhooks is workspace:manage_settings, which the API checks on
  // every shared-device admin route.
  const canManage = !isCheckingPermissions && canManageWebhooks();

  return (
    <SettingsPage
      title={t("settings:sharedDevices.title")}
      width="wide"
      documentTitle={t("settings:sharedDevices.pageTitle")}
      description={t("settings:sharedDevices.subtitle")}
    >
      {isCheckingPermissions || !workspace?.id ? (
        <Skeleton className="h-24 w-full" />
      ) : canManage ? (
        <SharedDevicesSettings workspaceId={workspace.id} />
      ) : (
        <SettingsGroup>
          <SettingsGroupMessage>
            {t("settings:sharedDevices.noAccess")}
          </SettingsGroupMessage>
        </SettingsGroup>
      )}
    </SettingsPage>
  );
}

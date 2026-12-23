import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { SettingsPage } from "@/components/settings-layout";
import { ExtensionsSettings } from "@/components/workspace-extension/extensions-settings";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/settings/workspace/extensions",
)({
  component: RouteComponent,
});

function RouteComponent() {
  const { t } = useTranslation();
  const { workspace, canManageWebhooks, isCheckingPermissions } =
    useWorkspacePermission();
  if (!workspace?.id) return null;
  return (
    <SettingsPage
      title={t("settings:extensions.title")}
      description={t("settings:extensions.description")}
      width="wide"
    >
      {isCheckingPermissions ? null : (
        <ExtensionsSettings
          workspaceId={workspace.id}
          canManage={canManageWebhooks()}
        />
      )}
    </SettingsPage>
  );
}

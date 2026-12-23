import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { NumberingSettings } from "@/components/numbering/numbering-settings";
import { SettingsPage } from "@/components/settings-layout";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/settings/workspace/numbering",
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
      title={t("records:numbering.title")}
      description={t("records:numbering.description")}
    >
      {isCheckingPermissions ? null : (
        <NumberingSettings
          workspaceId={workspace.id}
          // workspace:manage_settings, the permission the API asks for.
          canManage={canManageWebhooks()}
        />
      )}
    </SettingsPage>
  );
}

import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { SettingsPage } from "@/components/settings-layout";
import { GroupsSettings } from "@/components/workspace-group/groups-settings";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/settings/workspace/groups",
)({
  component: RouteComponent,
});

function RouteComponent() {
  const { t } = useTranslation();
  const { workspace, canManageGroups, isCheckingPermissions } =
    useWorkspacePermission();
  if (!workspace?.id) return null;
  return (
    <SettingsPage
      title={t("settings:groups.title")}
      description={t("settings:groups.description")}
    >
      {isCheckingPermissions ? null : (
        <GroupsSettings
          workspaceId={workspace.id}
          canManage={canManageGroups()}
        />
      )}
    </SettingsPage>
  );
}

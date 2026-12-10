import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { SettingsPage } from "@/components/settings-layout";
import { UnitsSettings } from "@/components/workspace-apps/units-settings";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/settings/workspace/units",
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
      title={t("apps:units.title")}
      description={t("apps:units.description")}
      width="wide"
    >
      {/* Wait for the permission answer so the read-only notice never flashes. */}
      {isCheckingPermissions ? null : (
        <UnitsSettings
          workspaceId={workspace.id}
          canManage={canManageWebhooks()}
        />
      )}
    </SettingsPage>
  );
}

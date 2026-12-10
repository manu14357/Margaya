import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { SettingsPage } from "@/components/settings-layout";
import { SitesSettings } from "@/components/workspace-apps/sites-settings";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/settings/workspace/sites",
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
      title={t("apps:sites.title")}
      description={t("apps:sites.description")}
    >
      {/* Wait for the permission answer so the read-only notice never flashes. */}
      {isCheckingPermissions ? null : (
        <SitesSettings
          workspaceId={workspace.id}
          canManage={canManageWebhooks()}
        />
      )}
    </SettingsPage>
  );
}

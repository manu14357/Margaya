import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { ImplementationHub } from "@/components/implementation/implementation-hub";
import { SettingsPage } from "@/components/settings-layout";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/settings/workspace/get-started",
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
      title={t("settings:implementation.title")}
      description={t("settings:implementation.description")}
    >
      {isCheckingPermissions ? null : (
        <ImplementationHub
          workspaceId={workspace.id}
          canCheck={canManageWebhooks()}
        />
      )}
    </SettingsPage>
  );
}

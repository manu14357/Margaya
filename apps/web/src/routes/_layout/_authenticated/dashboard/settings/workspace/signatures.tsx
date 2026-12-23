import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { SettingsPage } from "@/components/settings-layout";
import { SignatureSettings } from "@/components/signatures/signature-settings";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/settings/workspace/signatures",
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
      title={t("signatures:settings.title")}
      description={t("signatures:settings.description")}
    >
      {isCheckingPermissions ? null : (
        <SignatureSettings
          workspaceId={workspace.id}
          canManage={canManageWebhooks()}
        />
      )}
    </SettingsPage>
  );
}

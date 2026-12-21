import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { SettingsPage } from "@/components/settings-layout";
import { SignInSecuritySettings } from "@/components/workspace-security/sign-in-security-settings";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/settings/workspace/sign-in-security",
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
      title={t("settings:signInSecurity.title")}
      description={t("settings:signInSecurity.description")}
    >
      {isCheckingPermissions ? null : (
        <SignInSecuritySettings
          workspaceId={workspace.id}
          canManage={canManageWebhooks()}
        />
      )}
    </SettingsPage>
  );
}

import { createFileRoute } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ApprovalPoliciesSettings } from "@/components/approval-policies/approval-policies-settings";
import { SettingsPage } from "@/components/settings-layout";
import { Button } from "@/components/ui/button";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/settings/workspace/approvals",
)({
  component: RouteComponent,
});

function RouteComponent() {
  const { t } = useTranslation();
  const { workspace, canManageWebhooks, isCheckingPermissions } =
    useWorkspacePermission();
  const [creating, setCreating] = useState(false);
  if (!workspace?.id) return null;
  // workspace:manage_settings, the same right the API checks.
  const canManage = !isCheckingPermissions && canManageWebhooks();
  return (
    <SettingsPage
      title={t("approvalPolicies:title")}
      documentTitle={t("approvalPolicies:pageTitle")}
      description={
        isCheckingPermissions || canManage
          ? t("approvalPolicies:description")
          : t("approvalPolicies:noAccess")
      }
      width="wide"
      actions={
        canManage ? (
          <Button size="sm" onClick={() => setCreating(true)}>
            <Plus aria-hidden />
            {t("approvalPolicies:newPolicy")}
          </Button>
        ) : undefined
      }
    >
      {canManage && (
        <ApprovalPoliciesSettings
          workspaceId={workspace.id}
          creating={creating}
          onCreatingChange={setCreating}
        />
      )}
    </SettingsPage>
  );
}

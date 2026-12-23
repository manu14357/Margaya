import { createFileRoute } from "@tanstack/react-router";
import { History, MoreHorizontal, Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { SettingsPage, SettingsSection } from "@/components/settings-layout";
import { Button } from "@/components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "@/components/ui/menu";
import { Skeleton } from "@/components/ui/skeleton";
import { AutomationTemplates } from "@/components/workspace-rule/automation-templates";
import { emptyDraft } from "@/components/workspace-rule/rule-model";
import { WorkspaceRuleRuns } from "@/components/workspace-rule/workspace-rule-runs";
import {
  type Editing,
  WorkspaceRules,
} from "@/components/workspace-rule/workspace-rules";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/settings/workspace/automation",
)({
  component: RouteComponent,
});

/**
 * Settings → Workspace → Automation: rules that react to module records
 * (NCRs, inspections, maintenance orders, items, change requests). Needs
 * workspace:manage_settings, which the API checks on every call.
 */
function RouteComponent() {
  const { t } = useTranslation();
  const { workspace, canManageWebhooks, isCheckingPermissions } =
    useWorkspacePermission();
  const [editing, setEditing] = useState<Editing | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const workspaceId = workspace?.id;
  // workspace:manage_settings (the webhooks capability checks the same).
  const canManage = !isCheckingPermissions && canManageWebhooks();

  return (
    <SettingsPage
      title={t("workspaceRules:title")}
      documentTitle={t("workspaceRules:pageTitle")}
      description={t("workspaceRules:subtitle")}
      width="wide"
      actions={
        canManage && workspaceId ? (
          <div className="flex items-center gap-1">
            <Menu>
              <MenuTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    data-tip="automation.history"
                    aria-label={t("common:actions.moreActions")}
                    title={t("common:actions.moreActions")}
                  />
                }
              >
                <MoreHorizontal />
              </MenuTrigger>
              <MenuPopup align="end">
                <MenuItem onClick={() => setShowHistory((open) => !open)}>
                  <History />
                  {showHistory
                    ? t("workspaceRules:history.hide")
                    : t("workspaceRules:history.show")}
                </MenuItem>
              </MenuPopup>
            </Menu>
            <Button
              size="sm"
              data-tip="automation.newRule"
              disabled={Boolean(editing)}
              onClick={() => setEditing({ ruleId: null, draft: emptyDraft() })}
              aria-label={t("workspaceRules:newRule")}
              title={t("workspaceRules:newRule")}
            >
              <Plus />
              <span className="max-sm:sr-only">
                {t("workspaceRules:newRule")}
              </span>
            </Button>
          </div>
        ) : null
      }
    >
      {isCheckingPermissions ? (
        <div className="space-y-3" aria-busy="true">
          <Skeleton className="h-6 w-1/3" />
          <Skeleton className="h-24 w-full" />
        </div>
      ) : canManage && workspaceId ? (
        <>
          <SettingsSection
            title={t("workspaceRules:list.title")}
            description={t("workspaceRules:list.description")}
          >
            <WorkspaceRules
              workspaceId={workspaceId}
              editing={editing}
              onEditingChange={setEditing}
            />
          </SettingsSection>
          {showHistory && (
            <SettingsSection
              title={t("workspaceRules:history.title")}
              description={t("workspaceRules:history.description")}
            >
              <WorkspaceRuleRuns workspaceId={workspaceId} />
            </SettingsSection>
          )}
          <SettingsSection
            title={t("workspaceRules:templates.title")}
            description={t("workspaceRules:templates.description")}
          >
            <AutomationTemplates workspaceId={workspaceId} />
          </SettingsSection>
        </>
      ) : (
        <SettingsSection title={t("workspaceRules:list.title")}>
          <p className="text-muted-foreground text-sm">
            {t("workspaceRules:noAccess")}
          </p>
        </SettingsSection>
      )}
    </SettingsPage>
  );
}

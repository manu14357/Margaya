import { createFileRoute } from "@tanstack/react-router";
import { ArchiveRestore, MoreHorizontal, Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { SettingsPage, SettingsSection } from "@/components/settings-layout";
import { Button } from "@/components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "@/components/ui/menu";
import { Skeleton } from "@/components/ui/skeleton";
import { BackupDialog } from "@/components/workspace-backup/backup-dialog";
import { BackupList } from "@/components/workspace-backup/backup-list";
import { RestorePanel } from "@/components/workspace-backup/restore-panel";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/settings/workspace/backups",
)({
  component: RouteComponent,
});

/**
 * Settings → Workspace → Backups: owners back up the whole workspace and
 * restore a backup into a new workspace. The API checks ownership on every
 * call; the page only hides what would be refused.
 */
function RouteComponent() {
  const { t } = useTranslation();
  const { workspace, canDeleteWorkspace, isCheckingPermissions } =
    useWorkspacePermission();
  const [dialogOpen, setDialogOpen] = useState(false);
  const workspaceId = workspace?.id;
  // Backups are the workspace owner's: workspace:delete plus the owner role.
  const canBackUp = !isCheckingPermissions && canDeleteWorkspace();

  const scrollToRestore = () =>
    document
      .getElementById("workspace-restore")
      ?.scrollIntoView({ behavior: "smooth", block: "start" });

  return (
    <SettingsPage
      title={t("workspaceBackup:title")}
      documentTitle={t("workspaceBackup:pageTitle")}
      description={t("workspaceBackup:subtitle")}
      width="wide"
      actions={
        canBackUp && workspaceId ? (
          <div className="flex items-center gap-1">
            <Menu>
              <MenuTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("common:actions.moreActions")}
                    title={t("common:actions.moreActions")}
                  />
                }
              >
                <MoreHorizontal />
              </MenuTrigger>
              <MenuPopup align="end">
                <MenuItem onClick={scrollToRestore}>
                  <ArchiveRestore />
                  {t("workspaceBackup:restore.title")}
                </MenuItem>
              </MenuPopup>
            </Menu>
            <Button
              size="sm"
              onClick={() => setDialogOpen(true)}
              aria-label={t("workspaceBackup:backUpNow")}
              title={t("workspaceBackup:backUpNow")}
            >
              <Plus />
              <span className="max-sm:sr-only">
                {t("workspaceBackup:backUpNow")}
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
      ) : canBackUp && workspaceId ? (
        <SettingsSection
          title={t("workspaceBackup:list.title")}
          description={t("workspaceBackup:list.description")}
        >
          <BackupList workspaceId={workspaceId} />
        </SettingsSection>
      ) : (
        <SettingsSection title={t("workspaceBackup:list.title")}>
          <p className="text-muted-foreground text-sm">
            {t("workspaceBackup:ownersOnly")}
          </p>
        </SettingsSection>
      )}

      <div id="workspace-restore" className="scroll-mt-4">
        <SettingsSection
          title={t("workspaceBackup:restore.title")}
          description={t("workspaceBackup:restore.description")}
        >
          <RestorePanel />
        </SettingsSection>
      </div>

      {workspaceId && canBackUp && (
        <BackupDialog
          open={dialogOpen}
          onOpenChange={setDialogOpen}
          workspaceId={workspaceId}
        />
      )}
    </SettingsPage>
  );
}

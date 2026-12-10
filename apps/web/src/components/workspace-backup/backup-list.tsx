import { useQueryClient } from "@tanstack/react-query";
import { Archive, Download, Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  SettingsRowActions,
  SettingsTable,
  SettingsTableBody,
  SettingsTableCell,
  SettingsTableHead,
  SettingsTableHeader,
  SettingsTableMeta,
  SettingsTableRow,
} from "@/components/settings/settings-table";
import { SettingsEmptyState } from "@/components/settings-layout";
import { ExportStatusBadge } from "@/components/task-export/export-status-badge";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { CompactDate } from "@/components/ui/compact-date";
import { ErrorDisplay } from "@/components/ui/error-display";
import { Skeleton } from "@/components/ui/skeleton";
import type { WorkspaceBackup } from "@/fetchers/workspace-backup/workspace-backup";
import { useDeleteTaskExport } from "@/hooks/mutations/task-export/use-delete-task-export";
import { useDownloadTaskExport } from "@/hooks/mutations/task-export/use-download-task-export";
import {
  useWorkspaceBackups,
  workspaceBackupQueryKeys,
} from "@/hooks/queries/workspace-backup/use-workspace-backups";
import { useCurrentMinute } from "@/hooks/use-current-minute";
import { formatDateMedium } from "@/lib/format";
import { formatBytes } from "@/lib/format-bytes";
import { canDownload, displayExportStatus } from "@/lib/task-export/status";
import { toast } from "@/lib/toast";

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

/** The workspace's backups: status, size, download and delete. */
export function BackupList({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const now = useCurrentMinute();
  const queryClient = useQueryClient();
  const backups = useWorkspaceBackups(workspaceId);
  const download = useDownloadTaskExport();
  const remove = useDeleteTaskExport(workspaceId);
  const [pendingDelete, setPendingDelete] = useState<WorkspaceBackup | null>(
    null,
  );

  const handleDownload = (row: WorkspaceBackup) =>
    download.mutate(
      { id: row.id, fileName: row.fileName, sizeBytes: row.sizeBytes },
      {
        onError: (error) =>
          toast.error(
            errorMessage(error, t("workspaceBackup:toast.downloadError")),
          ),
      },
    );

  const handleDelete = () => {
    if (!pendingDelete) return;
    remove.mutate(pendingDelete.id, {
      onSuccess: () => {
        toast.success(t("workspaceBackup:toast.deleted"));
        setPendingDelete(null);
      },
      onError: (error) =>
        toast.error(
          errorMessage(error, t("workspaceBackup:toast.deleteError")),
        ),
      onSettled: () =>
        queryClient.invalidateQueries({
          queryKey: workspaceBackupQueryKeys.backups(workspaceId),
        }),
    });
  };

  if (backups.isLoading) {
    return (
      <div className="space-y-3 rounded-lg border bg-card p-4" aria-busy="true">
        {[0, 1, 2].map((index) => (
          <Skeleton key={index} className="h-6 w-full" />
        ))}
      </div>
    );
  }
  if (backups.isError) {
    return (
      <ErrorDisplay
        error={backups.error}
        onRetry={() => void backups.refetch()}
      />
    );
  }
  const rows = backups.data?.items ?? [];
  if (rows.length === 0) {
    return (
      <SettingsEmptyState
        icon={<Archive />}
        title={t("workspaceBackup:list.empty")}
        description={t("workspaceBackup:list.emptyHint")}
      />
    );
  }

  return (
    <>
      <SettingsTable aria-label={t("workspaceBackup:list.title")}>
        <SettingsTableHeader>
          <SettingsTableRow>
            <SettingsTableHead>
              {t("workspaceBackup:list.columns.backup")}
            </SettingsTableHead>
            <SettingsTableHead className="w-28">
              {t("workspaceBackup:list.columns.created")}
            </SettingsTableHead>
            <SettingsTableHead className="w-32">
              {t("workspaceBackup:list.columns.status")}
            </SettingsTableHead>
            <SettingsTableHead className="w-24" align="end" hideBelow="md">
              {t("workspaceBackup:list.columns.size")}
            </SettingsTableHead>
            <SettingsTableHead className="w-40" hideBelow="lg">
              {t("workspaceBackup:list.columns.expires")}
            </SettingsTableHead>
            <SettingsTableHead className="w-14">
              <span className="sr-only">
                {t("workspaceBackup:list.columns.actions")}
              </span>
            </SettingsTableHead>
          </SettingsTableRow>
        </SettingsTableHeader>
        <SettingsTableBody>
          {rows.map((row) => {
            const status = displayExportStatus(row, now);
            const downloadable = canDownload(row, now);
            const name = row.fileName ?? t("workspaceBackup:list.unnamed");
            const size = row.sizeBytes ? formatBytes(row.sizeBytes) : "—";
            const expires = row.expiresAt
              ? t(
                  downloadable
                    ? "workspaceBackup:list.expiresOn"
                    : "workspaceBackup:list.expiredOn",
                  { date: formatDateMedium(row.expiresAt) },
                )
              : "—";
            return (
              <SettingsTableRow key={row.id}>
                <SettingsTableCell kind="primary">
                  <span className="block font-medium">
                    {row.includeFiles
                      ? t("workspaceBackup:list.withFiles")
                      : t("workspaceBackup:list.withoutFiles")}
                  </span>
                  {row.fileName && (
                    <span className="block truncate text-muted-foreground text-xs">
                      {row.fileName}
                    </span>
                  )}
                  {Boolean(row.missingFileCount) && (
                    <span className="block truncate text-destructive text-xs">
                      {t("workspaceBackup:list.missingFiles", {
                        count: row.missingFileCount ?? 0,
                      })}
                    </span>
                  )}
                  <SettingsTableMeta hideAbove="md">
                    <span>{size}</span>
                  </SettingsTableMeta>
                  <SettingsTableMeta hideAbove="lg">
                    <span>{expires}</span>
                  </SettingsTableMeta>
                </SettingsTableCell>
                <SettingsTableCell
                  label={t("workspaceBackup:list.columns.created")}
                  className="text-muted-foreground"
                >
                  <CompactDate value={row.createdAt} />
                </SettingsTableCell>
                <SettingsTableCell
                  label={t("workspaceBackup:list.columns.status")}
                >
                  <ExportStatusBadge status={status} error={row.error} />
                </SettingsTableCell>
                <SettingsTableCell
                  align="end"
                  hideBelow="md"
                  className="whitespace-nowrap"
                >
                  {size}
                </SettingsTableCell>
                <SettingsTableCell
                  hideBelow="lg"
                  className="text-muted-foreground"
                >
                  {expires}
                </SettingsTableCell>
                <SettingsTableCell kind="actions">
                  <SettingsRowActions
                    name={name}
                    actions={[
                      ...(downloadable
                        ? [
                            {
                              label: t("workspaceBackup:list.download"),
                              icon: <Download />,
                              onClick: () => handleDownload(row),
                            },
                          ]
                        : []),
                      {
                        label: t("workspaceBackup:list.delete"),
                        icon: <Trash2 />,
                        destructive: true,
                        disabled: row.status === "processing",
                        onClick: () => setPendingDelete(row),
                      },
                    ]}
                  />
                </SettingsTableCell>
              </SettingsTableRow>
            );
          })}
        </SettingsTableBody>
      </SettingsTable>

      <AlertDialog
        open={Boolean(pendingDelete)}
        onOpenChange={(open) => {
          if (!open && !remove.isPending) setPendingDelete(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("workspaceBackup:list.deleteTitle")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("workspaceBackup:list.deleteDescription")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>
              {t("common:actions.cancel")}
            </AlertDialogClose>
            <Button
              variant="destructive"
              onClick={handleDelete}
              disabled={remove.isPending}
            >
              {remove.isPending
                ? t("common:actions.deleting")
                : t("common:actions.delete")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

export default BackupList;

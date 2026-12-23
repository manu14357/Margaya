import { useNavigate } from "@tanstack/react-router";
import { ArchiveRestore, FileArchive, RotateCcw } from "lucide-react";
import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import type {
  WorkspaceRestore,
  WorkspaceRestoreReport,
} from "@/fetchers/workspace-backup/workspace-backup";
import { useStartWorkspaceRestore } from "@/hooks/mutations/workspace-backup/use-workspace-backup-mutations";
import { useWorkspaceRestore } from "@/hooks/queries/workspace-backup/use-workspace-backups";
import { authClient } from "@/lib/auth-client";
import { formatDateMedium, formatNumber } from "@/lib/format";
import { toast } from "@/lib/toast";

// Restore a backup into a NEW workspace: pick the file, the server checks
// it (a dry run that writes nothing) and reports what would come over, then
// the person names the new workspace and confirms. Restoring never touches
// the current workspace.

const MAX_NAME = 100;

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

function RunProgress({ run }: { run: WorkspaceRestore }) {
  const { t } = useTranslation();
  const percent =
    run.total && run.total > 0
      ? Math.min(100, Math.round((run.done / run.total) * 100))
      : null;
  return (
    <div className="space-y-2" aria-live="polite">
      <p className="text-sm">
        {run.dryRun
          ? t("workspaceBackup:restore.checking")
          : t("workspaceBackup:restore.restoring")}
      </p>
      <Progress
        value={percent}
        aria-label={
          run.dryRun
            ? t("workspaceBackup:restore.checking")
            : t("workspaceBackup:restore.restoring")
        }
      />
      {run.total !== null && (
        <p className="text-muted-foreground text-xs tabular-nums">
          {t("workspaceBackup:restore.progress", {
            done: formatNumber(run.done),
            total: formatNumber(run.total),
          })}
        </p>
      )}
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="truncate font-medium text-sm tabular-nums">{value}</dd>
    </div>
  );
}

/** What a check found, or what a restore brought over. */
export function RestoreReportView({
  report,
}: {
  report: WorkspaceRestoreReport;
}) {
  const { t } = useTranslation();
  const skipped = report.rows.skipped;
  return (
    <div className="space-y-3">
      <dl className="grid grid-cols-2 gap-3 rounded-lg border bg-card p-3 sm:grid-cols-4">
        <Fact
          label={t("workspaceBackup:report.workspace")}
          value={report.backup.workspaceName}
        />
        <Fact
          label={t("workspaceBackup:report.madeOn")}
          value={formatDateMedium(report.backup.createdAt)}
        />
        <Fact
          label={t("workspaceBackup:report.records")}
          value={formatNumber(
            report.dryRun ? report.rows.total : report.rows.restored,
          )}
        />
        <Fact
          label={t("workspaceBackup:report.files")}
          value={
            report.backup.includeFiles
              ? formatNumber(report.files.total)
              : t("workspaceBackup:report.noFiles")
          }
        />
      </dl>
      <ul className="list-disc space-y-1 ps-5 text-muted-foreground text-xs">
        <li>
          {t("workspaceBackup:report.people", {
            count: report.people.total,
            joined: report.people.joined,
          })}
          {report.people.notJoined > 0 &&
            ` ${t("workspaceBackup:report.inviteOthers")}`}
        </li>
        {skipped > 0 && (
          <li>{t("workspaceBackup:report.skipped", { count: skipped })}</li>
        )}
        {report.attributedToYou > 0 && (
          <li>
            {t("workspaceBackup:report.attributed", {
              count: report.attributedToYou,
            })}
          </li>
        )}
        {report.files.missing > 0 && (
          <li>
            {t("workspaceBackup:report.missingFiles", {
              count: report.files.missing,
            })}
          </li>
        )}
        {report.disabledRules > 0 && (
          <li>
            {t("workspaceBackup:report.disabledRules", {
              count: report.disabledRules,
            })}
          </li>
        )}
        <li>{t("workspaceBackup:report.setUpAgain")}</li>
      </ul>
    </div>
  );
}

/** Makes the new workspace the active one before its Home opens. */
export function OpenRestoredWorkspace({
  workspaceId,
}: {
  workspaceId: string;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [opening, setOpening] = useState(false);
  const open = async () => {
    setOpening(true);
    try {
      const { error } = await authClient.organization.setActive({
        organizationId: workspaceId,
      });
      if (error) throw new Error(error.message);
      // The restore made it outside Better Auth, whose list can't know it yet.
      authClient.$store.notify("$listOrg");
      navigate({
        to: "/dashboard/workspace/$workspaceId",
        params: { workspaceId },
      });
    } catch {
      toast.error(t("workspaceBackup:toast.openError"));
      setOpening(false);
    }
  };
  return (
    <Button size="sm" onClick={open} disabled={opening}>
      {t("workspaceBackup:restore.open")}
    </Button>
  );
}

export function RestorePanel() {
  const { t } = useTranslation();
  const inputId = useId();
  const nameId = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const start = useStartWorkspaceRestore();
  const [file, setFile] = useState<File | null>(null);
  const [checkId, setCheckId] = useState<string | null>(null);
  const [restoreId, setRestoreId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [confirming, setConfirming] = useState(false);
  const check = useWorkspaceRestore(checkId);
  const restore = useWorkspaceRestore(restoreId);

  const reset = () => {
    setFile(null);
    setCheckId(null);
    setRestoreId(null);
    setName("");
    if (fileInput.current) fileInput.current.value = "";
  };

  const chooseFile = (chosen: File | null) => {
    if (!chosen) return;
    setFile(chosen);
    setRestoreId(null);
    setCheckId(null);
    start.mutate(
      { file: chosen, fileName: chosen.name, dryRun: true },
      {
        onSuccess: (run) => setCheckId(run.id),
        onError: (error) =>
          toast.error(
            errorMessage(error, t("workspaceBackup:toast.restoreError")),
          ),
      },
    );
  };

  const runRestore = () => {
    if (!file) return;
    setConfirming(false);
    start.mutate(
      {
        file,
        fileName: file.name,
        dryRun: false,
        name: name.trim() || undefined,
      },
      {
        onSuccess: (run) => setRestoreId(run.id),
        onError: (error) =>
          toast.error(
            errorMessage(error, t("workspaceBackup:toast.restoreError")),
          ),
      },
    );
  };

  const checked = check.data;
  const restored = restore.data;
  const checkReport = checked?.status === "completed" ? checked.report : null;
  const shownName = name || checkReport?.backup.workspaceName || "";
  const nameTooLong = shownName.trim().length > MAX_NAME;

  return (
    <div className="space-y-4">
      <input
        ref={fileInput}
        id={inputId}
        type="file"
        accept=".zip,application/zip"
        className="sr-only"
        tabIndex={-1}
        aria-label={t("workspaceBackup:restore.choose")}
        onChange={(event) => chooseFile(event.target.files?.[0] ?? null)}
      />

      {!file && (
        <div className="flex flex-col items-start gap-2 rounded-lg border border-dashed bg-card/60 p-4">
          <p className="text-muted-foreground text-sm">
            {t("workspaceBackup:restore.intro")}
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => fileInput.current?.click()}
          >
            <FileArchive />
            {t("workspaceBackup:restore.choose")}
          </Button>
        </div>
      )}

      {file && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <FileArchive className="size-4 text-muted-foreground" aria-hidden />
          <span className="min-w-0 flex-1 truncate font-medium">
            {file.name}
          </span>
          <Button
            variant="ghost"
            size="sm"
            onClick={reset}
            disabled={start.isPending}
          >
            <RotateCcw />
            {t("workspaceBackup:restore.chooseAnother")}
          </Button>
        </div>
      )}

      {file && start.isPending && !checkId && (
        <p className="text-muted-foreground text-sm" aria-live="polite">
          {t("workspaceBackup:restore.uploading")}
        </p>
      )}

      {checked?.status === "running" && <RunProgress run={checked} />}
      {checked?.status === "failed" && (
        <Alert variant="error">
          <AlertTitle>{t("workspaceBackup:restore.checkFailed")}</AlertTitle>
          <AlertDescription>{checked.error}</AlertDescription>
        </Alert>
      )}

      {checkReport && !restoreId && (
        <div className="space-y-4">
          <RestoreReportView report={checkReport} />
          <div className="space-y-1.5">
            <Label htmlFor={nameId}>
              {t("workspaceBackup:restore.nameLabel")}
            </Label>
            <Input
              id={nameId}
              value={shownName}
              maxLength={MAX_NAME + 1}
              onChange={(event) => setName(event.target.value)}
              aria-invalid={nameTooLong || !shownName.trim()}
            />
            <p className="text-muted-foreground text-xs">
              {t("workspaceBackup:restore.nameHint")}
            </p>
          </div>
          <Button
            size="sm"
            disabled={start.isPending || nameTooLong || !shownName.trim()}
            onClick={() => setConfirming(true)}
          >
            <ArchiveRestore />
            {t("workspaceBackup:restore.restore")}
          </Button>
        </div>
      )}

      {restored?.status === "running" && <RunProgress run={restored} />}
      {restored?.status === "failed" && (
        <Alert variant="error">
          <AlertTitle>{t("workspaceBackup:restore.restoreFailed")}</AlertTitle>
          <AlertDescription>{restored.error}</AlertDescription>
        </Alert>
      )}
      {restored?.status === "completed" && (
        <div className="space-y-3">
          <Alert variant="success">
            <AlertTitle>{t("workspaceBackup:restore.done")}</AlertTitle>
            <AlertDescription>
              {t("workspaceBackup:restore.doneHint")}
            </AlertDescription>
          </Alert>
          {restored.report && <RestoreReportView report={restored.report} />}
          {restored.workspaceId && (
            <OpenRestoredWorkspace workspaceId={restored.workspaceId} />
          )}
        </div>
      )}

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("workspaceBackup:restore.confirmTitle")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("workspaceBackup:restore.confirmDescription", {
                name: shownName.trim(),
              })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>
              {t("common:actions.cancel")}
            </AlertDialogClose>
            <Button onClick={runRestore}>
              {t("workspaceBackup:restore.restore")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

export default RestorePanel;

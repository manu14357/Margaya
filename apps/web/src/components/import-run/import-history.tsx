import { Download, Loader2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  getImportRun,
  type ImportRunSummary,
} from "@/fetchers/import-run/import-run";
import { useImportRuns } from "@/hooks/queries/import-run/use-import-runs";
import { formatDateTime } from "@/lib/format";
import { saveImportReport } from "@/lib/import-run/report-file";
import { toast } from "@/lib/toast";

const KIND_KEYS = {
  pages: "settings:tasksImportExport.runs.history.kind.pages",
  github: "settings:tasksImportExport.runs.history.kind.github",
  jira: "settings:tasksImportExport.runs.history.kind.jira",
} as const;

function HistoryRow({ run }: { run: ImportRunSummary }) {
  const { t, i18n } = useTranslation();
  const [isSaving, setIsSaving] = useState(false);

  const download = async () => {
    setIsSaving(true);
    try {
      saveImportReport(await getImportRun(run.id));
    } catch {
      toast.error(t("settings:tasksImportExport.runs.history.downloadError"));
    } finally {
      setIsSaving(false);
    }
  };

  const status =
    run.status === "running"
      ? t("settings:tasksImportExport.runs.history.running")
      : run.status === "failed" && !run.counts
        ? t("settings:tasksImportExport.runs.history.failed")
        : t("settings:tasksImportExport.runs.history.summary", {
            created: (run.counts?.created ?? 0) + (run.counts?.updated ?? 0),
            skipped: run.counts?.skipped ?? 0,
            failed: run.counts?.failed ?? 0,
          });

  return (
    <li className="flex items-center justify-between gap-3 py-2">
      <div className="min-w-0">
        <p className="truncate text-foreground text-sm">
          {t(KIND_KEYS[run.kind])}
          {run.source ? ` · ${run.source}` : ""}
        </p>
        <p className="truncate text-muted-foreground text-xs">
          {formatDateTime(run.createdAt, i18n.language)} · {status}
        </p>
      </div>
      {run.counts && (
        <Button
          variant="ghost"
          size="icon-sm"
          className="shrink-0"
          aria-label={t("settings:tasksImportExport.runs.downloadReport")}
          title={t("settings:tasksImportExport.runs.downloadReport")}
          disabled={isSaving}
          onClick={() => void download()}
        >
          {isSaving ? <Loader2 className="animate-spin" /> : <Download />}
        </Button>
      )}
    </li>
  );
}

/** The user's last imports into the project, with their reports. */
export function ImportHistory({ projectId }: { projectId: string }) {
  const { t } = useTranslation();
  const { data, isLoading, isError } = useImportRuns(projectId);
  // Dry runs are checks, not imports.
  const runs = (data ?? []).filter((run) => !run.dryRun).slice(0, 5);

  if (isLoading) {
    return (
      <p className="flex items-center gap-2 text-muted-foreground text-sm">
        <Loader2 className="size-4 animate-spin" />
        {t("settings:tasksImportExport.runs.history.loading")}
      </p>
    );
  }
  if (isError) {
    return (
      <p role="alert" className="text-destructive-foreground text-sm">
        {t("settings:tasksImportExport.runs.history.error")}
      </p>
    );
  }
  // Nothing to show until the first import: the dialog stays short.
  if (runs.length === 0) return null;

  return (
    <div className="rounded-md border border-border p-3">
      <p className="font-medium text-foreground text-sm">
        {t("settings:tasksImportExport.runs.history.title")}
      </p>
      <ul className="divide-y divide-border">
        {runs.map((run) => (
          <HistoryRow key={run.id} run={run} />
        ))}
      </ul>
    </div>
  );
}

export default ImportHistory;

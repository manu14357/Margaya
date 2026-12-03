import {
  ChevronDown,
  CircleCheck,
  CircleX,
  Download,
  RefreshCw,
  SkipForward,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import type { ImportRun } from "@/fetchers/import-run/import-run";
import { saveImportReport } from "@/lib/import-run/report-file";

// What an import did, or (for a dry run) what it would do. The reasons and
// notes come from the server as written; everything around them is
// translated here.

const TASK_KEYS = {
  willCreate: "settings:tasksImportExport.runs.tasks.willCreate",
  created: "settings:tasksImportExport.jira.result.created",
} as const;
const COUNT_KEYS = {
  pages: {
    willCreate: "settings:tasksImportExport.pages.willCreate",
    created: "settings:tasksImportExport.pages.created",
  },
  github: TASK_KEYS,
  jira: TASK_KEYS,
} as const;

const DETAIL_KEYS: Record<string, string> = {
  pageLinks: "settings:tasksImportExport.runs.details.pageLinks",
  images: "settings:tasksImportExport.runs.details.images",
  attachments: "settings:tasksImportExport.runs.details.attachments",
  folders: "settings:tasksImportExport.runs.details.folders",
  unusedFiles: "settings:tasksImportExport.runs.details.unusedFiles",
  comments: "settings:tasksImportExport.runs.details.comments",
  history: "settings:tasksImportExport.runs.details.history",
  relations: "settings:tasksImportExport.runs.details.relations",
  labels: "settings:tasksImportExport.runs.details.labels",
  milestones: "settings:tasksImportExport.runs.details.milestones",
  pullRequestsSkipped:
    "settings:tasksImportExport.runs.details.pullRequestsSkipped",
};

export function ImportRunReport({ run }: { run: ImportRun }) {
  const { t } = useTranslation();
  const { report } = run;
  const preview = run.dryRun;
  const counts = COUNT_KEYS[run.kind];
  const problems =
    report?.items.filter(
      (item) => item.outcome === "skipped" || item.outcome === "failed",
    ) ?? [];
  const details = Object.entries(report?.details ?? {}).filter(
    ([name, count]) => DETAIL_KEYS[name] && count > 0,
  );

  return (
    <div className="space-y-4 text-sm">
      {run.status === "failed" && (
        <Alert variant="error">
          <CircleX />
          <AlertDescription>
            {run.error || t("settings:tasksImportExport.runs.failedUnknown")}
          </AlertDescription>
        </Alert>
      )}

      {report && (
        <>
          <ul className="space-y-1.5">
            <li className="flex items-center gap-2 font-medium">
              <CircleCheck className="size-4 shrink-0 text-success" />
              {t(preview ? counts.willCreate : counts.created, {
                count: report.created,
              })}
            </li>
            {report.updated > 0 && (
              <li className="flex items-center gap-2 font-medium">
                <RefreshCw className="size-4 shrink-0 text-muted-foreground" />
                {t(
                  preview
                    ? "settings:tasksImportExport.runs.tasks.willUpdate"
                    : "settings:tasksImportExport.jira.result.updated",
                  { count: report.updated },
                )}
              </li>
            )}
            {report.skipped > 0 && (
              <li className="flex items-center gap-2">
                <SkipForward className="size-4 shrink-0 text-muted-foreground" />
                {t(
                  preview
                    ? "settings:tasksImportExport.runs.willSkip"
                    : "settings:tasksImportExport.runs.skipped",
                  { count: report.skipped },
                )}
              </li>
            )}
            {report.failed > 0 && (
              <li className="flex items-center gap-2 font-medium text-destructive-foreground">
                <CircleX className="size-4 shrink-0 text-destructive" />
                {t(
                  preview
                    ? "settings:tasksImportExport.runs.willFail"
                    : "settings:tasksImportExport.external.result.failed",
                  { count: report.failed },
                )}
              </li>
            )}
          </ul>

          {details.length > 0 && (
            <ul className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
              {details.map(([name, count]) => (
                <li key={name}>{t(DETAIL_KEYS[name] as string, { count })}</li>
              ))}
            </ul>
          )}

          {report.unmatchedPeople.length > 0 && (
            <div className="space-y-1">
              <p className="font-medium">
                {t("settings:tasksImportExport.runs.unmatched", {
                  count: report.unmatchedPeople.length,
                })}
              </p>
              <p className="break-words text-muted-foreground">
                {report.unmatchedPeople.join(", ")}
              </p>
            </div>
          )}

          {report.warnings.length > 0 && (
            <Collapsible defaultOpen={report.warnings.length <= 4}>
              <CollapsibleTrigger className="group inline-flex items-center gap-1 font-medium">
                <ChevronDown className="size-4 transition-transform group-data-panel-open:rotate-180" />
                {t("settings:tasksImportExport.runs.notesTitle", {
                  count: report.warnings.length,
                })}
              </CollapsibleTrigger>
              <CollapsiblePanel>
                <ul className="mt-2 max-h-48 space-y-1 overflow-y-auto rounded-lg border border-border p-3 text-muted-foreground">
                  {report.warnings.map((warning) => (
                    <li key={warning.message} className="break-words">
                      {t("settings:tasksImportExport.jira.result.warning", {
                        message: warning.message,
                        count: warning.count,
                      })}
                    </li>
                  ))}
                </ul>
              </CollapsiblePanel>
            </Collapsible>
          )}

          {problems.length > 0 && (
            <Collapsible
              defaultOpen={report.failed > 0 || problems.length <= 5}
            >
              <CollapsibleTrigger className="group inline-flex items-center gap-1 font-medium">
                <ChevronDown className="size-4 transition-transform group-data-panel-open:rotate-180" />
                {t("settings:tasksImportExport.runs.problemsTitle", {
                  count: report.skipped + report.failed,
                })}
              </CollapsibleTrigger>
              <CollapsiblePanel>
                <ul className="mt-2 max-h-48 space-y-1 overflow-y-auto rounded-lg border border-border p-3">
                  {problems.map((item) => (
                    <li
                      key={`${item.outcome}-${item.ref}`}
                      className={
                        item.outcome === "failed"
                          ? "break-words text-destructive-foreground"
                          : "break-words text-muted-foreground"
                      }
                    >
                      {t("settings:tasksImportExport.runs.problem", {
                        ref: item.ref,
                        reason: item.reason ?? "",
                      })}
                    </li>
                  ))}
                </ul>
                {report.itemsTruncated && (
                  <p className="mt-2 text-muted-foreground text-xs">
                    {t("settings:tasksImportExport.runs.truncated")}
                  </p>
                )}
              </CollapsiblePanel>
            </Collapsible>
          )}
        </>
      )}

      {report && !preview && (
        <Button
          variant="outline"
          size="sm"
          onClick={() => saveImportReport(run)}
        >
          <Download />
          {t("settings:tasksImportExport.runs.downloadReport")}
        </Button>
      )}
    </div>
  );
}

export default ImportRunReport;

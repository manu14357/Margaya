import { CircleAlert, FileText } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  type CsvImportStep,
  CsvImportSteps,
} from "@/components/task-import/csv-import-steps";
import { ImportDropZone } from "@/components/task-import/import-drop-zone";
import {
  PLANNED_STATUS,
  PRIORITY_LABEL_KEYS,
} from "@/components/task-import/jira-mapping-step";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import type { JiraExportImportOptions } from "@/fetchers/import-run/import-run";
import { useStartJiraExportImport } from "@/hooks/mutations/import-run/use-start-jira-export-import";
import { useImportRun } from "@/hooks/queries/import-run/use-import-run";
import { importErrorMessage } from "@/lib/import-run/error-message";
import { watchImportRun } from "@/lib/import-run/realtime";
import { ImportRunProgress } from "./import-run-progress";
import { ImportRunReport } from "./import-run-report";

const STEP_LABELS = {
  upload: "settings:tasksImportExport.csv.steps.upload",
  map: "settings:tasksImportExport.runs.steps.check",
  review: "settings:tasksImportExport.runs.steps.import",
} as const;

export const MAX_JIRA_EXPORT_BYTES = 30 * 1024 * 1024;
const ACCEPT = ".json,application/json,.xml,application/xml,text/xml";
const EXPORT_NAME = /\.(json|xml)$/i;

type Priority = keyof typeof PRIORITY_LABEL_KEYS;
const PRIORITIES = Object.keys(PRIORITY_LABEL_KEYS) as Priority[];
const isPriority = (value: string): value is Priority =>
  value in PRIORITY_LABEL_KEYS;

type JiraExportImportDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  project: {
    id: string;
    columns: ReadonlyArray<{ slug: string; name: string; group?: string }>;
  };
};

type Form = {
  importComments: boolean;
  importHistory: boolean;
  issueTypeAsLabel: boolean;
  update: boolean;
  sprintsAsCycles: boolean;
  componentsAsModules: boolean;
};

const EMPTY: Form = {
  importComments: true,
  importHistory: true,
  issueTypeAsLabel: true,
  update: false,
  sprintsAsCycles: false,
  componentsAsModules: false,
};

function OptionSwitch({
  label,
  hint,
  checked,
  onCheckedChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="space-y-0.5">
        <Label htmlFor={id}>{label}</Label>
        {hint && <p className="text-muted-foreground text-xs">{hint}</p>}
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onCheckedChange} />
    </div>
  );
}

/**
 * Import a JSON or XML export of issues, with their comments and change
 * history: pick the file, check what would be created (a dry run on the
 * server), match statuses and priorities, import, read the report.
 */
export function JiraExportImportDialog({
  open,
  onOpenChange,
  project,
}: JiraExportImportDialogProps) {
  const { t } = useTranslation();
  const [file, setFile] = useState<File | null>(null);
  const [form, setForm] = useState<Form>(EMPTY);
  const [statusMap, setStatusMap] = useState<Record<string, string>>({});
  const [priorityMap, setPriorityMap] = useState<Record<string, Priority>>({});
  const [error, setError] = useState<string | null>(null);
  const [checkId, setCheckId] = useState<string | null>(null);
  const [importId, setImportId] = useState<string | null>(null);
  const start = useStartJiraExportImport();
  const check = useImportRun(importId ? null : checkId).data;
  const imported = useImportRun(importId).data;

  useEffect(() => {
    if (!open) return;
    setFile(null);
    setForm(EMPTY);
    setStatusMap({});
    setPriorityMap({});
    setError(null);
    setCheckId(null);
    setImportId(null);
  }, [open]);

  // While this dialog shows the import, its end needs no toast.
  useEffect(() => {
    if (!open || !importId) return;
    return watchImportRun(importId);
  }, [open, importId]);

  const set = <K extends keyof Form>(key: K, value: Form[K]) =>
    setForm((current) => ({ ...current, [key]: value }));

  const choose = (picked: File) => {
    setError(null);
    if (!EXPORT_NAME.test(picked.name)) {
      setFile(null);
      setError(t("settings:tasksImportExport.jiraExport.errorType"));
      return;
    }
    if (picked.size > MAX_JIRA_EXPORT_BYTES) {
      setFile(null);
      setError(
        t("settings:tasksImportExport.jiraExport.errorTooLarge", {
          max: MAX_JIRA_EXPORT_BYTES / (1024 * 1024),
        }),
      );
      return;
    }
    setFile(picked);
  };

  const mapping = check?.report?.mapping ?? null;
  const available = mapping?.available;

  const optionsFor = (dryRun: boolean): JiraExportImportOptions => ({
    mode: form.update ? "update" : "skip",
    issueTypeAsLabel: form.issueTypeAsLabel,
    importComments: form.importComments,
    importHistory: form.importHistory,
    ...(dryRun
      ? {}
      : {
          sprintsAsCycles: form.sprintsAsCycles && Boolean(available?.cycles),
          componentsAsModules:
            form.componentsAsModules && Boolean(available?.modules),
          statusMap,
          priorityMap,
        }),
  });

  const begin = async (dryRun: boolean) => {
    if (!file || start.isPending) return;
    setError(null);
    try {
      const run = await start.mutateAsync({
        projectId: project.id,
        file,
        fileName: file.name,
        dryRun,
        options: optionsFor(dryRun),
      });
      if (dryRun) setCheckId(run.id);
      else setImportId(run.id);
    } catch (caught) {
      setError(
        importErrorMessage(
          caught,
          t("settings:tasksImportExport.runs.startError"),
        ),
      );
    }
  };

  const back = () => {
    setCheckId(null);
    setStatusMap({});
    setPriorityMap({});
    setError(null);
  };

  const importEnded = Boolean(imported && imported.status !== "running");
  const view = importId
    ? importEnded
      ? "result"
      : "importing"
    : checkId
      ? check && check.status !== "running"
        ? "checked"
        : "checking"
      : "source";
  const step: CsvImportStep =
    view === "source"
      ? "upload"
      : view === "checking" || view === "checked"
        ? "map"
        : view === "importing"
          ? "review"
          : "result";
  const writable =
    (check?.report?.created ?? 0) + (check?.report?.updated ?? 0);
  const columns = project.columns.filter((column) => column.group !== "triage");
  const backlog = t("settings:tasksImportExport.jira.backlog");
  const columnName = (slug: string) =>
    slug === PLANNED_STATUS
      ? backlog
      : (columns.find((column) => column.slug === slug)?.name ?? backlog);
  const canMap = check?.status === "completed" && writable > 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-0 p-0 sm:max-w-2xl">
        <DialogHeader className="space-y-3 border-border border-b px-6 py-5">
          <DialogTitle>
            {t("settings:tasksImportExport.jiraExport.title")}
          </DialogTitle>
          <CsvImportSteps step={step} labels={STEP_LABELS} />
        </DialogHeader>

        <div className="max-h-[65vh] space-y-4 overflow-y-auto px-6 py-5">
          {error && (
            <Alert variant="error">
              <CircleAlert />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          {view === "source" && (
            <>
              <div className="space-y-2 rounded-lg border border-border bg-muted/40 p-4 text-sm">
                <p className="text-foreground">
                  {t("settings:tasksImportExport.jiraExport.intro")}
                </p>
                <p className="text-muted-foreground">
                  {t("settings:tasksImportExport.jiraExport.limits")}
                </p>
              </div>
              <ImportDropZone
                accept={ACCEPT}
                hint={t("settings:tasksImportExport.jiraExport.dropHint")}
                buttonLabel={t("settings:tasksImportExport.selectFile")}
                onFile={choose}
                isBusy={start.isPending}
              />
              {file && (
                <p className="flex min-w-0 items-center gap-2 text-sm">
                  <FileText className="size-4 shrink-0 text-muted-foreground" />
                  <span className="truncate">{file.name}</span>
                </p>
              )}
              <div className="space-y-4">
                <OptionSwitch
                  label={t("settings:tasksImportExport.jira.importComments")}
                  hint={t("settings:tasksImportExport.github.commentsHint")}
                  checked={form.importComments}
                  onCheckedChange={(next) => set("importComments", next)}
                />
                <OptionSwitch
                  label={t("settings:tasksImportExport.jiraExport.history")}
                  hint={t("settings:tasksImportExport.jiraExport.historyHint")}
                  checked={form.importHistory}
                  onCheckedChange={(next) => set("importHistory", next)}
                />
                <OptionSwitch
                  label={t("settings:tasksImportExport.jira.issueTypeAsLabel")}
                  checked={form.issueTypeAsLabel}
                  onCheckedChange={(next) => set("issueTypeAsLabel", next)}
                />
                <OptionSwitch
                  label={t("settings:tasksImportExport.github.update")}
                  hint={t("settings:tasksImportExport.github.updateHint")}
                  checked={form.update}
                  onCheckedChange={(next) => set("update", next)}
                />
              </div>
            </>
          )}

          {view === "checking" && (
            <ImportRunProgress
              run={check}
              label={t("settings:tasksImportExport.jira.reading")}
            />
          )}

          {view === "checked" && check && (
            <>
              <p className="truncate text-muted-foreground text-sm">
                {check.source}
              </p>
              <ImportRunReport run={check} />

              {canMap && mapping && mapping.statuses.length > 0 && (
                <section className="space-y-2">
                  <h3 className="font-medium text-sm">
                    {t("settings:tasksImportExport.jira.statusesTitle")}
                  </h3>
                  <ul className="space-y-2">
                    {mapping.statuses.map((status) => {
                      const value =
                        statusMap[status.name] ?? status.suggestedStatus;
                      return (
                        <li
                          key={status.name}
                          className="flex flex-wrap items-center justify-between gap-2"
                        >
                          <span className="min-w-0 break-words text-sm">
                            {status.name}
                            <span className="ml-2 text-muted-foreground text-xs">
                              {status.category
                                ? t(
                                    "settings:tasksImportExport.jira.statusMetaCategory",
                                    {
                                      count: status.count,
                                      category: status.category,
                                    },
                                  )
                                : t(
                                    "settings:tasksImportExport.jira.statusMeta",
                                    { count: status.count },
                                  )}
                            </span>
                          </span>
                          <Select
                            value={value}
                            onValueChange={(next) => {
                              if (!next) return;
                              setStatusMap((current) => ({
                                ...current,
                                [status.name]: next,
                              }));
                            }}
                          >
                            <SelectTrigger
                              className="w-full sm:w-48"
                              aria-label={status.name}
                            >
                              <SelectValue>{columnName(value)}</SelectValue>
                            </SelectTrigger>
                            <SelectContent>
                              {columns.map((column) => (
                                <SelectItem
                                  key={column.slug}
                                  value={column.slug}
                                >
                                  {column.name}
                                </SelectItem>
                              ))}
                              <SelectItem value={PLANNED_STATUS}>
                                {backlog}
                              </SelectItem>
                            </SelectContent>
                          </Select>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              )}

              {canMap && mapping && mapping.priorities.length > 0 && (
                <section className="space-y-2">
                  <h3 className="font-medium text-sm">
                    {t("settings:tasksImportExport.jira.prioritiesTitle")}
                  </h3>
                  <ul className="space-y-2">
                    {mapping.priorities.map((priority) => {
                      const suggested = isPriority(priority.suggestedPriority)
                        ? priority.suggestedPriority
                        : "no-priority";
                      const value = priorityMap[priority.name] ?? suggested;
                      return (
                        <li
                          key={priority.name}
                          className="flex flex-wrap items-center justify-between gap-2"
                        >
                          <span className="min-w-0 break-words text-sm">
                            {priority.name}
                            <span className="ml-2 text-muted-foreground text-xs tabular-nums">
                              {priority.count}
                            </span>
                          </span>
                          <Select
                            value={value}
                            onValueChange={(next) => {
                              if (!next || !isPriority(next)) return;
                              setPriorityMap((current) => ({
                                ...current,
                                [priority.name]: next,
                              }));
                            }}
                          >
                            <SelectTrigger
                              className="w-full sm:w-48"
                              aria-label={priority.name}
                            >
                              <SelectValue>
                                {t(PRIORITY_LABEL_KEYS[value])}
                              </SelectValue>
                            </SelectTrigger>
                            <SelectContent>
                              {PRIORITIES.map((option) => (
                                <SelectItem key={option} value={option}>
                                  {t(PRIORITY_LABEL_KEYS[option])}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              )}

              {canMap && (available?.cycles || available?.modules) && (
                <section className="space-y-4">
                  <h3 className="font-medium text-sm">
                    {t("settings:tasksImportExport.jira.optionsTitle")}
                  </h3>
                  {available.cycles && (
                    <OptionSwitch
                      label={t(
                        "settings:tasksImportExport.jira.sprintsAsCycles",
                      )}
                      checked={form.sprintsAsCycles}
                      onCheckedChange={(next) => set("sprintsAsCycles", next)}
                    />
                  )}
                  {available.modules && (
                    <OptionSwitch
                      label={t(
                        "settings:tasksImportExport.jira.componentsAsModules",
                      )}
                      checked={form.componentsAsModules}
                      onCheckedChange={(next) =>
                        set("componentsAsModules", next)
                      }
                    />
                  )}
                </section>
              )}

              {check.status === "completed" && writable === 0 && (
                <p className="text-muted-foreground text-sm">
                  {t("settings:tasksImportExport.github.nothing")}
                </p>
              )}
            </>
          )}

          {view === "importing" && (
            <>
              <ImportRunProgress
                run={imported}
                label={t("settings:tasksImportExport.github.importing")}
              />
              <p className="text-muted-foreground text-sm">
                {t("settings:tasksImportExport.runs.background")}
              </p>
            </>
          )}

          {view === "result" && imported && <ImportRunReport run={imported} />}
        </div>

        <DialogFooter className="gap-2 sm:gap-2">
          {view === "source" && (
            <>
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                {t("common:actions.cancel")}
              </Button>
              <Button
                onClick={() => void begin(true)}
                disabled={!file || start.isPending}
              >
                {t("settings:tasksImportExport.github.check")}
              </Button>
            </>
          )}
          {view === "checking" && (
            <Button variant="outline" onClick={back}>
              {t("settings:tasksImportExport.csv.back")}
            </Button>
          )}
          {view === "checked" && (
            <>
              <Button variant="outline" onClick={back}>
                {t("settings:tasksImportExport.csv.back")}
              </Button>
              {check?.status === "completed" && (
                <Button
                  onClick={() => void begin(false)}
                  disabled={writable === 0 || start.isPending}
                >
                  {t("settings:tasksImportExport.jira.importAction", {
                    count: writable,
                  })}
                </Button>
              )}
            </>
          )}
          {view === "importing" && (
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              {t("common:actions.close")}
            </Button>
          )}
          {view === "result" && (
            <Button onClick={() => onOpenChange(false)}>
              {t("settings:tasksImportExport.csv.result.done")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default JiraExportImportDialog;

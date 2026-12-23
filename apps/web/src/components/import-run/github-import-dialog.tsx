import { CircleAlert } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  type CsvImportStep,
  CsvImportSteps,
} from "@/components/task-import/csv-import-steps";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Radio, RadioGroup } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import type { GithubImportInput } from "@/fetchers/import-run/import-run";
import { useStartGithubImport } from "@/hooks/mutations/import-run/use-start-github-import";
import useGetGithubIntegration from "@/hooks/queries/github-integration/use-get-github-integration";
import { useImportRun } from "@/hooks/queries/import-run/use-import-run";
import { importErrorMessage } from "@/lib/import-run/error-message";
import { watchImportRun } from "@/lib/import-run/realtime";
import { ImportRunProgress } from "./import-run-progress";
import { ImportRunReport } from "./import-run-report";

const STEP_LABELS = {
  upload: "settings:tasksImportExport.github.steps.source",
  map: "settings:tasksImportExport.runs.steps.check",
  review: "settings:tasksImportExport.runs.steps.import",
} as const;

const PLANNED_STATUS = "planned";
const REPOSITORY = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/;

const STATES = ["all", "open", "closed"] as const;
type IssueFilter = (typeof STATES)[number];
const FILTER_KEYS = {
  all: "settings:tasksImportExport.github.stateAll",
  open: "settings:tasksImportExport.github.stateOpen",
  closed: "settings:tasksImportExport.github.stateClosed",
} as const;

// The server names each issue state in `category`.
const STATE_KEYS = {
  open: "settings:tasksImportExport.github.states.open",
  closed: "settings:tasksImportExport.github.states.closed",
  notPlanned: "settings:tasksImportExport.github.states.notPlanned",
} as const;
type IssueState = keyof typeof STATE_KEYS;
const isIssueState = (value: string | null): value is IssueState =>
  value !== null && value in STATE_KEYS;

type GithubImportDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  project: {
    id: string;
    columns: ReadonlyArray<{ slug: string; name: string; group?: string }>;
  };
};

type Form = {
  from: "connection" | "token";
  repository: string;
  token: string;
  state: IssueFilter;
  importComments: boolean;
  milestonesAsCycles: boolean;
  update: boolean;
};

const EMPTY: Form = {
  from: "token",
  repository: "",
  token: "",
  state: "all",
  importComments: true,
  milestonesAsCycles: true,
  update: false,
};

function OptionSwitch({
  label,
  hint,
  checked,
  onCheckedChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="space-y-0.5">
        <Label htmlFor={id}>{label}</Label>
        <p className="text-muted-foreground text-xs">{hint}</p>
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onCheckedChange} />
    </div>
  );
}

/**
 * Import a repository's issues as tasks: say where to read from, check what
 * would be created (a dry run on the server), choose the columns, import,
 * read the report. The token lives in this dialog until it closes.
 */
export function GithubImportDialog({
  open,
  onOpenChange,
  project,
}: GithubImportDialogProps) {
  const { t } = useTranslation();
  const repositoryId = useId();
  const tokenId = useId();
  const stateId = useId();
  const [form, setForm] = useState<Form>(EMPTY);
  const [statusMap, setStatusMap] = useState<
    Partial<Record<IssueState, string>>
  >({});
  const [error, setError] = useState<string | null>(null);
  const [checkId, setCheckId] = useState<string | null>(null);
  const [importId, setImportId] = useState<string | null>(null);
  const start = useStartGithubImport();
  const integration = useGetGithubIntegration(open ? project.id : "").data;
  const connected =
    integration && !integration.requiresVerification
      ? `${integration.repositoryOwner}/${integration.repositoryName}`
      : null;
  const check = useImportRun(importId ? null : checkId).data;
  const imported = useImportRun(importId).data;

  useEffect(() => {
    if (!open) return;
    setForm(EMPTY);
    setStatusMap({});
    setError(null);
    setCheckId(null);
    setImportId(null);
  }, [open]);

  // A connection, once known, is the easier way in.
  const [offered, setOffered] = useState(false);
  useEffect(() => {
    if (!open) {
      setOffered(false);
      return;
    }
    if (!connected || offered) return;
    setOffered(true);
    setForm((current) => ({ ...current, from: "connection" }));
  }, [open, connected, offered]);

  // While this dialog shows the import, its end needs no toast.
  useEffect(() => {
    if (!open || !importId) return;
    return watchImportRun(importId);
  }, [open, importId]);

  const set = <K extends keyof Form>(key: K, value: Form[K]) =>
    setForm((current) => ({ ...current, [key]: value }));

  const usesToken = form.from === "token" || !connected;
  const repository = form.repository.trim();
  const canCheck = usesToken
    ? REPOSITORY.test(repository) && form.token.trim().length > 0
    : true;

  const request = (dryRun: boolean): GithubImportInput => ({
    ...(usesToken ? { token: form.token.trim(), repository } : {}),
    dryRun,
    options: {
      state: form.state,
      mode: form.update ? "update" : "skip",
      importComments: form.importComments,
      milestonesAsCycles: form.milestonesAsCycles,
      ...(dryRun ? {} : { statusMap }),
    },
  });

  const begin = async (dryRun: boolean) => {
    if (start.isPending) return;
    setError(null);
    try {
      const run = await start.mutateAsync({
        projectId: project.id,
        ...request(dryRun),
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
  const states = (check?.report?.mapping?.statuses ?? []).flatMap((status) =>
    isIssueState(status.category)
      ? [{ ...status, state: status.category }]
      : [],
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-0 p-0 sm:max-w-2xl">
        <DialogHeader className="space-y-3 border-border border-b px-6 py-5">
          <DialogTitle>
            {t("settings:tasksImportExport.github.title")}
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
            <form
              className="space-y-5"
              onSubmit={(event) => {
                event.preventDefault();
                if (canCheck) void begin(true);
              }}
            >
              <p className="rounded-lg border border-border bg-muted/40 p-4 text-sm">
                {t("settings:tasksImportExport.github.intro")}
              </p>

              {connected && (
                <RadioGroup
                  aria-label={t("settings:tasksImportExport.github.from")}
                  className="gap-2"
                  value={form.from}
                  onValueChange={(value) =>
                    set("from", value === "token" ? "token" : "connection")
                  }
                >
                  <Label className="flex items-center gap-2 font-normal">
                    <Radio value="connection" />
                    <span className="min-w-0 break-words">
                      {t("settings:tasksImportExport.github.connected", {
                        repository: connected,
                      })}
                    </span>
                  </Label>
                  <Label className="flex items-center gap-2 font-normal">
                    <Radio value="token" />
                    {t("settings:tasksImportExport.github.other")}
                  </Label>
                </RadioGroup>
              )}

              {usesToken && (
                <div className="space-y-4">
                  <div className="space-y-1.5">
                    <Label htmlFor={repositoryId}>
                      {t("settings:tasksImportExport.github.repository")}
                    </Label>
                    <Input
                      id={repositoryId}
                      value={form.repository}
                      placeholder={t(
                        "settings:tasksImportExport.github.repositoryPlaceholder",
                      )}
                      autoComplete="off"
                      spellCheck={false}
                      aria-invalid={
                        repository.length > 0 && !REPOSITORY.test(repository)
                      }
                      onChange={(event) =>
                        set("repository", event.target.value)
                      }
                    />
                    {repository.length > 0 && !REPOSITORY.test(repository) && (
                      <p className="text-destructive-foreground text-xs">
                        {t(
                          "settings:tasksImportExport.github.repositoryInvalid",
                        )}
                      </p>
                    )}
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor={tokenId}>
                      {t("settings:tasksImportExport.github.token")}
                    </Label>
                    <Input
                      id={tokenId}
                      type="password"
                      value={form.token}
                      autoComplete="off"
                      spellCheck={false}
                      onChange={(event) => set("token", event.target.value)}
                    />
                    <p className="text-muted-foreground text-xs">
                      {t("settings:tasksImportExport.github.tokenHint")}
                    </p>
                  </div>
                </div>
              )}

              <div className="space-y-1.5">
                <Label htmlFor={stateId} className="flex">
                  {t("settings:tasksImportExport.github.state")}
                </Label>
                <Select
                  value={form.state}
                  onValueChange={(next) => {
                    if (next) set("state", next as IssueFilter);
                  }}
                >
                  <SelectTrigger id={stateId} className="w-full sm:w-64">
                    <SelectValue>{t(FILTER_KEYS[form.state])}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {STATES.map((state) => (
                      <SelectItem key={state} value={state}>
                        {t(FILTER_KEYS[state])}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-4">
                <OptionSwitch
                  label={t("settings:tasksImportExport.github.comments")}
                  hint={t("settings:tasksImportExport.github.commentsHint")}
                  checked={form.importComments}
                  onCheckedChange={(next) => set("importComments", next)}
                />
                <OptionSwitch
                  label={t("settings:tasksImportExport.github.milestones")}
                  hint={t("settings:tasksImportExport.github.milestonesHint")}
                  checked={form.milestonesAsCycles}
                  onCheckedChange={(next) => set("milestonesAsCycles", next)}
                />
                <OptionSwitch
                  label={t("settings:tasksImportExport.github.update")}
                  hint={t("settings:tasksImportExport.github.updateHint")}
                  checked={form.update}
                  onCheckedChange={(next) => set("update", next)}
                />
              </div>
              {/* Enter in a field starts the check. */}
              <button type="submit" hidden />
            </form>
          )}

          {view === "checking" && (
            <ImportRunProgress
              run={check}
              label={t("settings:tasksImportExport.github.checking")}
            />
          )}

          {view === "checked" && check && (
            <>
              <p className="truncate text-muted-foreground text-sm">
                {check.source}
              </p>
              <ImportRunReport run={check} />
              {check.status === "completed" &&
                writable > 0 &&
                states.length > 0 && (
                  <section className="space-y-2">
                    <h3 className="font-medium text-sm">
                      {t("settings:tasksImportExport.github.statusesTitle")}
                    </h3>
                    <ul className="space-y-2">
                      {states.map((status) => {
                        const value =
                          statusMap[status.state] ?? status.suggestedStatus;
                        const name = t(STATE_KEYS[status.state]);
                        return (
                          <li
                            key={status.state}
                            className="flex flex-wrap items-center justify-between gap-2"
                          >
                            <span className="text-sm">
                              {name}
                              <span className="ml-2 text-muted-foreground text-xs tabular-nums">
                                {status.count}
                              </span>
                            </span>
                            <Select
                              value={value}
                              onValueChange={(next) => {
                                if (!next) return;
                                setStatusMap((current) => ({
                                  ...current,
                                  [status.state]: next,
                                }));
                              }}
                            >
                              <SelectTrigger
                                className="w-full sm:w-48"
                                aria-label={name}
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
                disabled={!canCheck || start.isPending}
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
                  {t("settings:tasksImportExport.github.importAction", {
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

export default GithubImportDialog;

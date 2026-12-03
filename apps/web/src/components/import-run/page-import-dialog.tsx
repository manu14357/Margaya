import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { CircleAlert, FileArchive, FolderOpen, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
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
import { useStartPageImport } from "@/hooks/mutations/import-run/use-start-page-import";
import { useImportRun } from "@/hooks/queries/import-run/use-import-run";
import { pageQueryKeys } from "@/hooks/queries/page/page-query-keys";
import {
  MAX_PAGE_IMPORT_BYTES,
  MAX_PAGE_IMPORT_FILES,
  type PageImportProblem,
  preparePageImport,
} from "@/lib/import-run/files";
import { watchImportRun } from "@/lib/import-run/realtime";
import { ImportRunProgress } from "./import-run-progress";
import { ImportRunReport } from "./import-run-report";

const STEP_LABELS = {
  upload: "settings:tasksImportExport.csv.steps.upload",
  map: "settings:tasksImportExport.runs.steps.check",
  review: "settings:tasksImportExport.runs.steps.import",
} as const;

const ACCEPT =
  ".zip,application/zip,.md,.markdown,text/markdown,.html,.htm,text/html,image/*,.pdf";

type PageImportDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  project: { id: string; workspaceId: string };
};

/** Error text from the API: its JSON message, else the raw text. */
function messageOf(error: unknown, fallback: string) {
  if (!(error instanceof Error) || !error.message) return fallback;
  try {
    const parsed = JSON.parse(error.message) as { message?: unknown };
    if (typeof parsed.message === "string") return parsed.message;
  } catch {
    // Plain text.
  }
  return error.message;
}

/**
 * Import pages from a Markdown or HTML export: pick the files, check what
 * would be created (a dry run on the server), import, read the report.
 */
export function PageImportDialog({
  open,
  onOpenChange,
  project,
}: PageImportDialogProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const filesInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const token = useRef(0);
  const [upload, setUpload] = useState<{ file: Blob; fileName: string } | null>(
    null,
  );
  const [isPacking, setIsPacking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checkId, setCheckId] = useState<string | null>(null);
  const [importId, setImportId] = useState<string | null>(null);
  const start = useStartPageImport();
  const check = useImportRun(importId ? null : checkId).data;
  const imported = useImportRun(importId).data;

  useEffect(() => {
    if (!open) return;
    token.current += 1;
    setUpload(null);
    setIsPacking(false);
    setError(null);
    setCheckId(null);
    setImportId(null);
  }, [open]);

  // While this dialog shows the import, its end needs no toast.
  useEffect(() => {
    if (!open || !importId) return;
    return watchImportRun(importId);
  }, [open, importId]);

  const importEnded = Boolean(imported && imported.status !== "running");
  useEffect(() => {
    if (!importEnded) return;
    void queryClient.invalidateQueries({
      queryKey: pageQueryKeys.list(project.id),
    });
  }, [importEnded, project.id, queryClient]);

  const problemText = (problem: PageImportProblem) => {
    if (problem === "tooLarge") {
      return t("settings:tasksImportExport.pages.errorTooLarge", {
        max: MAX_PAGE_IMPORT_BYTES / (1024 * 1024),
      });
    }
    if (problem === "tooMany") {
      return t("settings:tasksImportExport.pages.errorTooMany", {
        max: MAX_PAGE_IMPORT_FILES,
      });
    }
    return t("settings:tasksImportExport.pages.errorNoPages");
  };

  const begin = async (files: File[]) => {
    if (files.length === 0) return;
    const current = ++token.current;
    setError(null);
    setUpload(null);
    setCheckId(null);
    setIsPacking(true);
    try {
      const prepared = await preparePageImport(files);
      if (current !== token.current) return;
      if (!prepared.ok) {
        setError(problemText(prepared.problem));
        return;
      }
      const run = await start.mutateAsync({
        projectId: project.id,
        file: prepared.file,
        fileName: prepared.fileName,
        dryRun: true,
      });
      if (current !== token.current) return;
      setUpload({ file: prepared.file, fileName: prepared.fileName });
      setCheckId(run.id);
    } catch (caught) {
      if (current !== token.current) return;
      setError(
        messageOf(caught, t("settings:tasksImportExport.runs.startError")),
      );
    } finally {
      if (current === token.current) setIsPacking(false);
    }
  };

  const runImport = async () => {
    if (!upload || start.isPending) return;
    setError(null);
    try {
      const run = await start.mutateAsync({
        projectId: project.id,
        file: upload.file,
        fileName: upload.fileName,
        dryRun: false,
      });
      setImportId(run.id);
    } catch (caught) {
      setError(
        messageOf(caught, t("settings:tasksImportExport.runs.startError")),
      );
    }
  };

  const back = () => {
    token.current += 1;
    setUpload(null);
    setCheckId(null);
    setError(null);
  };

  const pick = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = [...(event.target.files ?? [])];
    // The same files can be picked again after an error.
    event.target.value = "";
    void begin(files);
  };

  const view = importId
    ? importEnded
      ? "result"
      : "importing"
    : checkId
      ? check && check.status !== "running"
        ? "checked"
        : "checking"
      : "upload";
  const step: CsvImportStep =
    view === "upload"
      ? "upload"
      : view === "checking" || view === "checked"
        ? "map"
        : view === "importing"
          ? "review"
          : "result";
  const creatable = check?.report?.created ?? 0;
  const isBusy = isPacking || start.isPending;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-0 p-0 sm:max-w-2xl">
        <DialogHeader className="space-y-3 border-border border-b px-6 py-5">
          <DialogTitle>
            {t("settings:tasksImportExport.pages.title")}
          </DialogTitle>
          <CsvImportSteps step={step} labels={STEP_LABELS} />
        </DialogHeader>

        <div className="space-y-4 px-6 py-5">
          {error && (
            <Alert variant="error">
              <CircleAlert />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          {view === "upload" && (
            <>
              <div className="space-y-2 rounded-lg border border-border bg-muted/40 p-4 text-sm">
                <p className="text-foreground">
                  {t("settings:tasksImportExport.pages.intro")}
                </p>
                <p className="text-muted-foreground">
                  {t("settings:tasksImportExport.pages.limits")}
                </p>
              </div>
              {/* biome-ignore lint/a11y/noStaticElementInteractions: the buttons inside are the accessible way to pick files */}
              <div
                className="rounded-lg border-2 border-border border-dashed bg-muted/60 p-6 text-center transition-colors hover:border-ring"
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => {
                  event.preventDefault();
                  if (!isBusy) void begin([...event.dataTransfer.files]);
                }}
              >
                <div className="flex flex-col items-center gap-2">
                  <Upload className="size-8 text-muted-foreground" />
                  <p className="text-muted-foreground text-sm">
                    {t("settings:tasksImportExport.pages.dropHint")}
                  </p>
                  <div className="mt-2 flex flex-wrap justify-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isBusy}
                      onClick={() => filesInput.current?.click()}
                    >
                      <FileArchive />
                      {t("settings:tasksImportExport.pages.chooseFiles")}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isBusy}
                      onClick={() => folderInput.current?.click()}
                    >
                      <FolderOpen />
                      {t("settings:tasksImportExport.pages.chooseFolder")}
                    </Button>
                  </div>
                  <input
                    ref={filesInput}
                    type="file"
                    multiple
                    accept={ACCEPT}
                    onChange={pick}
                    className="hidden"
                    data-testid="page-import-files"
                  />
                  <input
                    ref={folderInput}
                    type="file"
                    multiple
                    onChange={pick}
                    className="hidden"
                    {...{ webkitdirectory: "" }}
                  />
                </div>
              </div>
              {isBusy && (
                <ImportRunProgress
                  run={undefined}
                  label={t("settings:tasksImportExport.pages.sending")}
                />
              )}
            </>
          )}

          {view === "checking" && (
            <ImportRunProgress
              run={check}
              label={t("settings:tasksImportExport.pages.checking")}
            />
          )}

          {view === "checked" && check && (
            <>
              <p className="truncate text-muted-foreground text-sm">
                {upload?.fileName}
              </p>
              <ImportRunReport run={check} />
              {check.status === "completed" && creatable > 0 && (
                <p className="text-muted-foreground text-sm">
                  {t("settings:tasksImportExport.pages.again")}
                </p>
              )}
            </>
          )}

          {view === "importing" && (
            <>
              <ImportRunProgress
                run={imported}
                label={t("settings:tasksImportExport.pages.importing")}
              />
              <p className="text-muted-foreground text-sm">
                {t("settings:tasksImportExport.runs.background")}
              </p>
            </>
          )}

          {view === "result" && imported && <ImportRunReport run={imported} />}
        </div>

        <DialogFooter className="gap-2 sm:gap-2">
          {view === "upload" && (
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              {t("common:actions.cancel")}
            </Button>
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
                  onClick={() => void runImport()}
                  disabled={creatable === 0 || start.isPending}
                >
                  {t("settings:tasksImportExport.pages.importAction", {
                    count: creatable,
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
            <>
              {(imported?.report?.created ?? 0) > 0 && (
                <Button
                  variant="outline"
                  onClick={() => {
                    onOpenChange(false);
                    void navigate({
                      to: "/dashboard/workspace/$workspaceId/project/$projectId/pages",
                      params: {
                        workspaceId: project.workspaceId,
                        projectId: project.id,
                      },
                    });
                  }}
                >
                  {t("settings:tasksImportExport.pages.openPages")}
                </Button>
              )}
              <Button onClick={() => onOpenChange(false)}>
                {t("settings:tasksImportExport.csv.result.done")}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default PageImportDialog;

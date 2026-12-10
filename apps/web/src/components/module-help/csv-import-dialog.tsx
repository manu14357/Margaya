import { TriangleAlert, Upload } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { RecordImportReport } from "@/fetchers/module-help/module-import";
import {
  type ModuleImportKind,
  useModuleImport,
} from "@/hooks/mutations/module-help/use-module-import";
import { HttpError } from "@/lib/http-error";
import { toast } from "@/lib/toast";

const MAX_BYTES = 1024 * 1024;

const COLUMNS: Record<ModuleImportKind, string> = {
  gauges: "code, role, calibration_interval_days, owner",
  failureModes: "name, type, active",
};

/** The toolbar button that opens a module CSV import. */
export function ImportCsvButton({
  workspaceId,
  kind,
}: {
  workspaceId: string;
  kind: ModuleImportKind;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const label = t("setupChecklist:import.button");
  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="h-7.5 text-xs sm:h-7.5 sm:text-xs"
        title={label}
        onClick={() => setOpen(true)}
      >
        <Upload aria-hidden />
        <span className="max-sm:sr-only">{label}</span>
      </Button>
      <CsvImportDialog
        workspaceId={workspaceId}
        kind={kind}
        open={open}
        onOpenChange={setOpen}
      />
    </>
  );
}

/**
 * A module CSV import: pick a file, check it (a dry run listing every
 * problem by row), then import. Nothing is written while any row has a
 * problem.
 */
export function CsvImportDialog({
  workspaceId,
  kind,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  kind: ModuleImportKind;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const fileId = useId();
  const run = useModuleImport(workspaceId, kind);
  const [csv, setCsv] = useState("");
  const [result, setResult] = useState<RecordImportReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setCsv("");
      setResult(null);
      setError(null);
    }
  }
  const copy =
    kind === "gauges"
      ? {
          title: t("setupChecklist:import.gauges.title"),
          description: t("setupChecklist:import.gauges.description"),
        }
      : {
          title: t("setupChecklist:import.failureModes.title"),
          description: t("setupChecklist:import.failureModes.description"),
        };

  const go = async (dryRun: boolean) => {
    setError(null);
    try {
      const outcome = await run.mutateAsync({ csv, dryRun });
      setResult(outcome);
      if (outcome.committed) {
        toast.success(
          t("setupChecklist:import.done", {
            created: outcome.created,
            updated: outcome.updated,
          }),
        );
        onOpenChange(false);
      }
    } catch (caught) {
      setError(
        caught instanceof HttpError && caught.status === 413
          ? t("setupChecklist:import.tooBig")
          : t("setupChecklist:import.error"),
      );
    }
  };

  const canImport =
    result?.dryRun === true &&
    result.problems.length === 0 &&
    result.create + result.update > 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription>{copy.description}</DialogDescription>
        </DialogHeader>
        <DialogPanel className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor={fileId}>{t("setupChecklist:import.file")}</Label>
            <Input
              id={fileId}
              type="file"
              accept=".csv,text/csv"
              onChange={async (event) => {
                const file = event.target.files?.[0];
                setResult(null);
                setError(null);
                setCsv("");
                if (!file) return;
                if (file.size > MAX_BYTES) {
                  setError(t("setupChecklist:import.tooBig"));
                  return;
                }
                setCsv(await file.text());
              }}
            />
          </div>
          <p className="text-muted-foreground text-xs">
            {t("setupChecklist:import.columns", { columns: COLUMNS[kind] })}
          </p>
          {result && (
            <div className="space-y-2 text-sm" aria-live="polite">
              {result.ignoredColumns.length > 0 && (
                <Alert variant="warning">
                  <TriangleAlert aria-hidden />
                  <AlertTitle>
                    {t("setupChecklist:import.ignoredTitle")}
                  </AlertTitle>
                  <AlertDescription>
                    {t("setupChecklist:import.ignoredColumns", {
                      columns: result.ignoredColumns.join(", "),
                    })}
                  </AlertDescription>
                </Alert>
              )}
              {result.problems.length === 0 ? (
                <p>
                  {t("setupChecklist:import.preview", {
                    create: result.create,
                    update: result.update,
                    skip: result.skip,
                  })}
                </p>
              ) : (
                <>
                  <p className="font-medium">
                    {t("setupChecklist:import.problems")}
                  </p>
                  <ul className="max-h-40 list-disc space-y-0.5 overflow-y-auto break-words ps-5 text-muted-foreground">
                    {result.problems.map((problem) => (
                      <li
                        key={`${problem.row}-${problem.column}-${problem.message}`}
                      >
                        {problem.row > 0
                          ? t("setupChecklist:import.row", {
                              row: problem.row,
                              message: problem.message,
                            })
                          : problem.message}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          )}
          {error && (
            <p role="alert" className="text-destructive-foreground text-sm">
              {error}
            </p>
          )}
        </DialogPanel>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t("setupChecklist:import.cancel")}
          </Button>
          {canImport ? (
            <Button loading={run.isPending} onClick={() => void go(false)}>
              {t("setupChecklist:import.run")}
            </Button>
          ) : (
            <Button
              variant="outline"
              disabled={!csv}
              loading={run.isPending}
              onClick={() => void go(true)}
            >
              {t("setupChecklist:import.check")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

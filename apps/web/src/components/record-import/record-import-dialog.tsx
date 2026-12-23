import { TriangleAlert } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { ImportMatch } from "@/components/ai-people/import-match";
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
import type { ImportKind } from "@/fetchers/ai/people";
import { downloadCsv } from "@/lib/analytics/export";
import { HttpError } from "@/lib/http-error";
import { toast } from "@/lib/toast";
import { type ImportProblem, ImportProblems } from "./import-problems";
import { type MissingLookup, MissingLookups } from "./missing-lookups";

const MAX_BYTES = 1024 * 1024;

export type RecordImportReport = {
  dryRun: boolean;
  committed: boolean;
  create: number;
  update: number;
  skip: number;
  created: number;
  updated: number;
  ignoredColumns: string[];
  problems: ImportProblem[];
  /** Names the file uses that don't exist yet, when the import can make them. */
  missing?: MissingLookup[];
};

/** The header row of an import's columns, as a file to fill in. */
export function headerTemplate(columns: string, kind?: string) {
  return {
    fileName: `${(kind ?? "import").replaceAll("_", "-")}.csv`,
    csv: `${columns.split(/,\s*/).join(",")}\n`,
  };
}

/**
 * A list's CSV import: pick a file, check it (a dry run listing every
 * problem by row), then import. Nothing is written while any row has a
 * problem.
 */
export function RecordImportDialog<
  Report extends RecordImportReport = RecordImportReport,
>({
  open,
  onOpenChange,
  title,
  description,
  columns,
  importKind,
  template,
  send,
  pending,
  summary,
  details,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  /** The columns the file may have, as they are spelled there. */
  columns: string;
  /** Which import this is, for help with a file in other words. */
  importKind?: ImportKind;
  /**
   * A file to start from: the header row and an example row or two. Left out,
   * the file has just the header row.
   */
  template?: { fileName: string; csv: string };
  send: (input: {
    csv: string;
    dryRun: boolean;
    createMissing?: boolean;
  }) => Promise<Report>;
  pending: boolean;
  /** What a check without problems found, in words; else the counts. */
  summary?: (report: Report) => string;
  /** More of what a check found, below the summary. */
  details?: (report: Report) => ReactNode;
}) {
  const { t } = useTranslation();
  const fileId = useId();
  const [csv, setCsv] = useState("");
  const [result, setResult] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [createMissing, setCreateMissing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setCsv("");
      setResult(null);
      setError(null);
      setCreateMissing(false);
    }
  }
  const go = async (dryRun: boolean, makeMissing = createMissing) => {
    setError(null);
    setImporting(!dryRun);
    try {
      const outcome = await send(
        makeMissing ? { csv, dryRun, createMissing: true } : { csv, dryRun },
      );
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
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogPanel className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor={fileId}>{t("setupChecklist:import.file")}</Label>
            <Input
              id={fileId}
              type="file"
              accept=".csv,text/csv"
              // A new choice starts over, so the same file, fixed after a
              // check, is read again instead of the old copy being checked.
              onClick={(event) => {
                event.currentTarget.value = "";
                setCsv("");
                setResult(null);
                setError(null);
              }}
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
            {t("setupChecklist:import.columns", { columns })}{" "}
            <button
              type="button"
              className="font-medium text-foreground underline underline-offset-2"
              onClick={() => {
                const file = template ?? headerTemplate(columns, importKind);
                downloadCsv(file.fileName, file.csv);
              }}
            >
              {t("setupChecklist:import.template")}
            </button>
          </p>
          {importKind && (
            <ImportMatch
              kind={importKind}
              csv={csv}
              onApply={(next) => {
                setCsv(next);
                setResult(null);
                setError(null);
              }}
            />
          )}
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
                  {summary
                    ? summary(result)
                    : t("setupChecklist:import.preview", {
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
                  <ImportProblems problems={result.problems} />
                </>
              )}
              {details?.(result)}
              <MissingLookups
                missing={result.missing ?? []}
                createMissing={createMissing}
                onCreateMissingChange={(value) => {
                  // A new choice is checked again before it is imported.
                  setCreateMissing(value);
                  void go(true, value);
                }}
              />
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
          {/* Two buttons in their own places: a second press on Check never
              lands on Import. */}
          <Button
            variant="outline"
            disabled={!csv || pending}
            loading={pending && !importing}
            onClick={() => void go(true)}
          >
            {t("setupChecklist:import.check")}
          </Button>
          <Button
            disabled={!canImport || pending}
            loading={pending && importing}
            onClick={() => void go(false)}
          >
            {t("setupChecklist:import.run")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

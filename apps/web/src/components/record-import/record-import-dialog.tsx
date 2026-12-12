import { TriangleAlert } from "lucide-react";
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
import { HttpError } from "@/lib/http-error";
import { toast } from "@/lib/toast";
import { type ImportProblem, ImportProblems } from "./import-problems";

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
};

/**
 * A list's CSV import: pick a file, check it (a dry run listing every
 * problem by row), then import. Nothing is written while any row has a
 * problem.
 */
export function RecordImportDialog({
  open,
  onOpenChange,
  title,
  description,
  columns,
  send,
  pending,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  /** The columns the file may have, as they are spelled there. */
  columns: string;
  send: (input: {
    csv: string;
    dryRun: boolean;
  }) => Promise<RecordImportReport>;
  pending: boolean;
}) {
  const { t } = useTranslation();
  const fileId = useId();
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
  const go = async (dryRun: boolean) => {
    setError(null);
    try {
      const outcome = await send({ csv, dryRun });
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
            {t("setupChecklist:import.columns", { columns })}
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
                  <ImportProblems problems={result.problems} />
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
            <Button loading={pending} onClick={() => void go(false)}>
              {t("setupChecklist:import.run")}
            </Button>
          ) : (
            <Button
              variant="outline"
              disabled={!csv}
              loading={pending}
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

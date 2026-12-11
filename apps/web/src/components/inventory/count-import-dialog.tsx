import { CircleAlert, FileUp } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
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
import type {
  StockCount,
  StockCountImportReport,
} from "@/fetchers/inventory/counts";
import { useImportCount } from "@/hooks/mutations/inventory/use-count-mutations";
import { fromLocalInput, toLocalInput } from "@/lib/maintenance/datetime";
import { toast } from "@/lib/toast";
import { inventoryErrorText } from "./count-errors";

/** The API's limit; checked here too so a large file fails fast. */
const MAX_IMPORT_BYTES = 4 * 1024 * 1024;

/**
 * Results from the count's own CSV file: a dry run first, which writes
 * nothing and lists every problem, then every row or none.
 */
export function CountImportDialog({
  workspaceId,
  count,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  count: StockCount;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const ids = { file: useId(), at: useId() };
  const fileRef = useRef<HTMLInputElement>(null);
  const run = useImportCount(workspaceId, count.id);
  const [file, setFile] = useState<{ name: string; csv: string } | null>(null);
  const [countedAt, setCountedAt] = useState("");
  const [report, setReport] = useState<StockCountImportReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setFile(null);
    setCountedAt("");
    setReport(null);
    setError(null);
  }, [open]);

  const readFile = async (chosen: File | undefined) => {
    if (!chosen) return;
    setReport(null);
    if (chosen.size > MAX_IMPORT_BYTES) {
      setFile(null);
      setError(t("inventory:counts.import.tooLarge"));
      return;
    }
    setError(null);
    setFile({ name: chosen.name, csv: await chosen.text() });
  };

  const send = async (dryRun: boolean) => {
    if (!file) return;
    setError(null);
    // The field has no seconds, so the first minute reads as too early.
    const at = fromLocalInput(countedAt);
    const from = count.snapshotAt;
    const time = at && from && at < from ? from : at;
    try {
      const answer = await run.mutateAsync({
        csv: file.csv,
        dryRun,
        ...(time ? { countedAt: time } : {}),
      });
      setReport(answer);
      if (!dryRun && answer.committed) {
        toast.success(
          t("inventory:counts.import.done", {
            count: answer.created + answer.updated,
          }),
        );
        onOpenChange(false);
      }
    } catch (caught) {
      setError(inventoryErrorText(caught, t("inventory:counts.import.failed")));
    }
  };

  const changes = report ? report.create + report.update : 0;
  const ready = report?.dryRun === true && report.problems.length === 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("inventory:counts.import.title")}</DialogTitle>
          <DialogDescription>
            {t("inventory:counts.import.description")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="space-y-4">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <input
              ref={fileRef}
              id={ids.file}
              type="file"
              accept=".csv,text/csv,text/plain"
              aria-label={t("inventory:counts.import.chooseFile")}
              tabIndex={-1}
              className="sr-only"
              onChange={(event) => {
                void readFile(event.target.files?.[0]);
                // The same file, corrected, can be chosen again.
                event.target.value = "";
              }}
            />
            <Button
              type="button"
              variant="outline"
              onClick={() => fileRef.current?.click()}
            >
              <FileUp aria-hidden />
              {t("inventory:counts.import.chooseFile")}
            </Button>
            <span className="min-w-0 break-all text-muted-foreground text-sm">
              {file?.name ?? t("inventory:counts.import.noFile")}
            </span>
          </div>
          <div className="flex flex-col items-start gap-1.5">
            <Label htmlFor={ids.at}>
              {t("inventory:counts.import.countedAt")}
            </Label>
            <Input
              id={ids.at}
              type="datetime-local"
              className="sm:max-w-64"
              value={countedAt}
              min={toLocalInput(count.snapshotAt)}
              max={toLocalInput(new Date().toISOString())}
              onChange={(event) => {
                setCountedAt(event.target.value);
                setReport(null);
              }}
            />
            <p className="text-muted-foreground text-xs">
              {t("inventory:counts.import.countedAtHint")}
            </p>
          </div>
          {report && (
            <div
              className="space-y-2 rounded-md border bg-card px-3 py-2.5 text-sm"
              aria-live="polite"
            >
              <p className="font-medium">
                {report.problems.length > 0
                  ? t("inventory:counts.import.notWritten")
                  : t("inventory:counts.import.checked", {
                      count: report.total,
                    })}
              </p>
              <p className="text-muted-foreground text-xs">
                {t("inventory:counts.import.summary", {
                  create: report.create,
                  update: report.update,
                  skip: report.skip,
                })}
              </p>
              {report.problems.length > 0 && (
                <ul className="max-h-48 space-y-1 overflow-y-auto">
                  {report.problems.map((problem, index) => (
                    <li
                      // Row and column can repeat with different messages.
                      // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list per report
                      key={index}
                      className="flex items-start gap-2 text-xs"
                    >
                      <CircleAlert
                        aria-hidden
                        className="mt-0.5 size-3.5 shrink-0 text-destructive"
                      />
                      <span className="min-w-0 break-words">
                        {problem.row > 0 &&
                          t("inventory:counts.import.problemAt", {
                            row: problem.row,
                            column: problem.column ?? "",
                          })}{" "}
                        {problem.message}
                      </span>
                    </li>
                  ))}
                </ul>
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
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
          >
            {t("inventory:counts.form.cancel")}
          </Button>
          {ready && changes > 0 ? (
            <Button loading={run.isPending} onClick={() => void send(false)}>
              {t("inventory:counts.import.run", { count: changes })}
            </Button>
          ) : (
            <Button
              loading={run.isPending}
              disabled={!file}
              onClick={() => void send(true)}
            >
              {t("inventory:counts.import.check")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

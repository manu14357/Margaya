import { FileUp } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ImportMatch } from "@/components/ai-people/import-match";
import { errorText } from "@/components/maintenance/maintenance-common";
import { ImportProblems } from "@/components/record-import/import-problems";
import { MissingLookups } from "@/components/record-import/missing-lookups";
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
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { ImportItemsReport } from "@/fetchers/item/item";
import { useImportItems } from "@/hooks/mutations/item/use-item-mutations";
import { toast } from "@/lib/toast";

/** The API's limit (2 MB); checked here too so a large file fails fast. */
const MAX_IMPORT_BYTES = 2 * 1024 * 1024;
export const ITEM_CSV_HEADER =
  "number,revision,kind,name,description,unit,supply,tracking,category,status,active,external_ref,external_url";

/**
 * CSV import: a dry run first, which writes nothing and lists every problem,
 * then the import itself. Either every row is written or none is.
 */
export function ImportItemsDialog({
  workspaceId,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const ids = { csv: useId(), file: useId() };
  const fileRef = useRef<HTMLInputElement>(null);
  const run = useImportItems(workspaceId);
  const [csv, setCsv] = useState("");
  const [report, setReport] = useState<ImportItemsReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [createMissing, setCreateMissing] = useState(false);

  useEffect(() => {
    if (open) {
      setCsv("");
      setReport(null);
      setError(null);
      setCreateMissing(false);
    }
  }, [open]);

  const readFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX_IMPORT_BYTES) {
      setError(t("items:import.tooLarge"));
      return;
    }
    setCsv(await file.text());
    setReport(null);
    setError(null);
  };

  const send = async (dryRun: boolean, makeMissing = createMissing) => {
    setError(null);
    try {
      const answer = await run.mutateAsync(
        makeMissing ? { csv, dryRun, createMissing: true } : { csv, dryRun },
      );
      setReport(answer);
      if (!dryRun && answer.committed) {
        toast.success(
          t("items:import.done", {
            created: answer.created,
            updated: answer.updated,
          }),
        );
        onOpenChange(false);
      }
    } catch (caught) {
      setError(errorText(caught, t("items:import.failed")));
    }
  };

  const checked = report?.dryRun === true;
  const clean = checked && report.problems.length === 0;
  const changes = report ? report.create + report.update : 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("items:import.title")}</DialogTitle>
          <DialogDescription>{t("items:import.description")}</DialogDescription>
        </DialogHeader>
        <DialogPanel className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileRef}
              id={ids.file}
              type="file"
              accept=".csv,text/csv,text/plain"
              className="sr-only"
              onChange={(event) => {
                void readFile(event.target.files?.[0]);
                // Choosing the same file again, after fixing it, must read it again.
                event.target.value = "";
              }}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => fileRef.current?.click()}
            >
              <FileUp aria-hidden />
              {t("items:import.chooseFile")}
            </Button>
            <span className="text-muted-foreground text-xs">
              {t("items:import.orPaste")}
            </span>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={ids.csv}>{t("items:import.csvLabel")}</Label>
            <Textarea
              id={ids.csv}
              value={csv}
              rows={6}
              spellCheck={false}
              className="font-mono text-xs"
              placeholder={ITEM_CSV_HEADER}
              onChange={(event) => {
                setCsv(event.target.value);
                setReport(null);
              }}
            />
            <p className="text-muted-foreground text-xs">
              {t("items:import.columnsHint")}
            </p>
          </div>
          <ImportMatch
            kind="items"
            csv={csv}
            onApply={(next) => {
              setCsv(next);
              setReport(null);
              setError(null);
            }}
          />
          {report && (
            <div
              className="space-y-2 rounded-md border bg-card px-3 py-2.5 text-sm"
              aria-live="polite"
            >
              <p className="font-medium">
                {checked
                  ? t("items:import.checked", { total: report.total })
                  : t("items:import.notWritten")}
              </p>
              <p className="text-muted-foreground text-xs">
                {t("items:import.summary", {
                  create: report.create,
                  update: report.update,
                  skip: report.skip,
                })}
              </p>
              {report.ignoredColumns.length > 0 && (
                <p className="text-muted-foreground text-xs">
                  {t("items:import.ignored", {
                    columns: report.ignoredColumns.join(", "),
                  })}
                </p>
              )}
              {report.problems.length > 0 && (
                <ImportProblems problems={report.problems} />
              )}
              <MissingLookups
                missing={report.missing}
                createMissing={createMissing}
                onCreateMissingChange={(value) => {
                  // A new choice is checked again before it is imported.
                  setCreateMissing(value);
                  void send(true, value);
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
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
          >
            {t("items:actions.cancel")}
          </Button>
          {clean && changes > 0 ? (
            <Button loading={run.isPending} onClick={() => void send(false)}>
              {t("items:import.run", { count: changes })}
            </Button>
          ) : (
            <Button
              loading={run.isPending}
              disabled={!csv.trim()}
              onClick={() => void send(true)}
            >
              {t("items:import.check")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

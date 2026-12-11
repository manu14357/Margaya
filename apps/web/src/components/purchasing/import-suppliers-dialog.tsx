import { CircleAlert, FileUp } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { OptionSelect } from "@/components/maintenance/maintenance-common";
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
import { Textarea } from "@/components/ui/textarea";
import type { ImportSuppliersReport } from "@/fetchers/purchasing/suppliers";
import { useImportSuppliers } from "@/hooks/mutations/purchasing/use-supplier-mutations";
import { toast } from "@/lib/toast";
import { useSupplierFieldLabel } from "./supplier-labels";
import { FormError, FormField, usePurchasingError } from "./supplier-ui";

/** The API's limit (2 MB); checked here too so a large file fails fast. */
const MAX_IMPORT_BYTES = 2 * 1024 * 1024;
/** Shown of a long list; the rest is counted. */
const MAX_LISTED = 50;
export const SUPPLIER_CSV_HEADER =
  "number,name,email,phone,website,stage,currency,payment_terms,lead_time_days,contact_name,contact_email,city,country";

/**
 * CSV import of suppliers. A check comes first: it writes nothing and shows
 * the problems, which suppliers the file differs from and which new rows
 * look like a supplier already there. Suppliers already there are left alone
 * unless the person chooses to update them, and one that changed after the
 * check is refused, not written over.
 */
export function ImportSuppliersDialog({
  workspaceId,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const ids = { csv: useId(), existing: useId() };
  const fileRef = useRef<HTMLInputElement>(null);
  const run = useImportSuppliers(workspaceId);
  const explain = usePurchasingError();
  const fieldLabel = useSupplierFieldLabel();
  const [csv, setCsv] = useState("");
  const [existing, setExisting] = useState<"skip" | "update">("skip");
  const [report, setReport] = useState<ImportSuppliersReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setCsv("");
    setExisting("skip");
    setReport(null);
    setError(null);
  }, [open]);

  const change = (next: string) => {
    setCsv(next);
    setReport(null);
    setError(null);
  };

  const readFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX_IMPORT_BYTES) {
      setError(t("purchasing:suppliers.import.tooLarge"));
      return;
    }
    change(await file.text());
  };

  const send = async (dryRun: boolean) => {
    setError(null);
    try {
      const answer = await run.mutateAsync({
        csv,
        dryRun,
        existing,
        ...(!dryRun && report ? { checkedAt: report.checkedAt } : {}),
      });
      setReport(answer);
      if (!dryRun && answer.committed) {
        toast.success(
          t("purchasing:suppliers.import.done", {
            created: answer.created,
            updated: answer.updated,
          }),
        );
        onOpenChange(false);
      }
    } catch (caught) {
      setError(explain(caught, t("purchasing:suppliers.import.failed")));
    }
  };

  const clean = report?.dryRun === true && report.problems.length === 0;
  const changes = report ? report.create + report.update : 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("purchasing:suppliers.import.title")}</DialogTitle>
          <DialogDescription>
            {t("purchasing:suppliers.import.description")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileRef}
              type="file"
              accept=".csv,text/csv,text/plain"
              className="sr-only"
              tabIndex={-1}
              aria-label={t("purchasing:suppliers.import.chooseFile")}
              onChange={(event) => {
                void readFile(event.target.files?.[0]);
                // Choosing the same file again reads it again.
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
              {t("purchasing:suppliers.import.chooseFile")}
            </Button>
            <span className="text-muted-foreground text-xs">
              {t("purchasing:suppliers.import.orPaste")}
            </span>
          </div>
          <FormField
            id={ids.csv}
            label={t("purchasing:suppliers.import.csvLabel")}
            hint={t("purchasing:suppliers.import.columnsHint")}
          >
            <Textarea
              id={ids.csv}
              value={csv}
              rows={6}
              spellCheck={false}
              className="font-mono text-xs"
              placeholder={SUPPLIER_CSV_HEADER}
              onChange={(event) => change(event.target.value)}
            />
          </FormField>
          <FormField
            id={ids.existing}
            label={t("purchasing:suppliers.import.existing")}
            hint={
              existing === "update"
                ? t("purchasing:suppliers.import.updateHint")
                : t("purchasing:suppliers.import.skipHint")
            }
          >
            <OptionSelect
              id={ids.existing}
              value={existing}
              onChange={(value) => {
                setExisting(value === "update" ? "update" : "skip");
                setReport(null);
              }}
              options={[
                {
                  value: "skip",
                  label: t("purchasing:suppliers.import.skip"),
                },
                {
                  value: "update",
                  label: t("purchasing:suppliers.import.update"),
                },
              ]}
            />
          </FormField>
          {report && <Report report={report} fieldLabel={fieldLabel} />}
          <FormError>{error}</FormError>
        </DialogPanel>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
          >
            {t("common:actions.cancel")}
          </Button>
          {clean && changes > 0 ? (
            <Button loading={run.isPending} onClick={() => void send(false)}>
              {t("purchasing:suppliers.import.run", { count: changes })}
            </Button>
          ) : (
            <Button
              loading={run.isPending}
              disabled={!csv.trim()}
              onClick={() => void send(true)}
            >
              {t("purchasing:suppliers.import.check")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Report({
  report,
  fieldLabel,
}: {
  report: ImportSuppliersReport;
  fieldLabel: (field: string) => string;
}) {
  const { t } = useTranslation();
  const updating = report.existing === "update";
  return (
    <div
      className="space-y-3 rounded-md border bg-card px-3 py-2.5 text-sm"
      aria-live="polite"
    >
      <div className="space-y-1">
        <p className="font-medium">
          {report.dryRun
            ? t("purchasing:suppliers.import.checked", { count: report.total })
            : t("purchasing:suppliers.import.notWritten")}
        </p>
        <p className="text-muted-foreground text-xs">
          {t("purchasing:suppliers.import.summary", {
            create: report.create,
            update: report.update,
            skip: report.skip,
          })}
        </p>
        {report.ignoredColumns.length > 0 && (
          <p className="text-muted-foreground text-xs">
            {t("purchasing:suppliers.import.ignored", {
              columns: report.ignoredColumns.join(", "),
            })}
          </p>
        )}
      </div>
      {report.problems.length > 0 && (
        <ReportList
          title={t("purchasing:suppliers.import.problems")}
          rows={report.problems.map((problem) => ({
            alert: true,
            text:
              problem.row > 0
                ? `${t("purchasing:suppliers.import.problemAt", {
                    row: problem.row,
                    column: problem.column ?? "",
                  })} ${problem.message}`
                : problem.message,
          }))}
        />
      )}
      {report.differences.length > 0 && (
        <ReportList
          title={
            updating
              ? t("purchasing:suppliers.import.willChange", {
                  count: report.differences.length,
                })
              : t("purchasing:suppliers.import.differs", {
                  count: report.differences.length,
                })
          }
          rows={report.differences.map((row) => ({
            text: `${row.number} ${row.name}: ${row.fields.map(fieldLabel).join(", ")}`,
          }))}
        />
      )}
      {report.similar.length > 0 && (
        <ReportList
          title={t("purchasing:suppliers.import.similar", {
            count: report.similar.length,
          })}
          rows={report.similar.map((row) => ({
            text: t("purchasing:suppliers.import.similarRow", {
              name: row.name,
              number: row.number,
              existing: row.existingName,
            }),
          }))}
        />
      )}
    </div>
  );
}

function ReportList({
  title,
  rows,
}: {
  title: string;
  rows: { text: string; alert?: boolean }[];
}) {
  const { t } = useTranslation();
  return (
    <div className="space-y-1">
      <p className="font-medium text-xs">{title}</p>
      <ul className="max-h-40 space-y-1 overflow-y-auto">
        {rows.slice(0, MAX_LISTED).map((row, index) => (
          <li
            // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list per report; lines can repeat
            key={index}
            className="flex items-start gap-2 text-xs"
          >
            {row.alert && (
              <CircleAlert
                aria-hidden
                className="mt-0.5 size-3.5 shrink-0 text-destructive"
              />
            )}
            <span className="min-w-0 break-words">{row.text}</span>
          </li>
        ))}
      </ul>
      {rows.length > MAX_LISTED && (
        <p className="text-muted-foreground text-xs">
          {t("purchasing:suppliers.import.moreRows", {
            count: rows.length - MAX_LISTED,
          })}
        </p>
      )}
    </div>
  );
}

import { CircleAlert, FileUp } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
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
import { toast } from "@/lib/toast";
import { FormError, FormField, usePurchasingError } from "./supplier-ui";

/** Shown of a long list; the rest is counted. */
const MAX_LISTED = 50;

type ImportMode = "skip" | "update";
type ImportReport = {
  dryRun: boolean;
  committed: boolean;
  total: number;
  created: number;
  updated: number;
  checkedAt: string;
  ignoredColumns: string[];
  problems: { row: number; column: string | null; message: string }[];
};
type ImportInput = {
  csv: string;
  dryRun: boolean;
  existing: ImportMode;
  checkedAt?: string;
};

type ImportCsvDialogProps<Report extends ImportReport> = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  columnsHint: string;
  /** An example header line, shown while the field is empty. */
  header: string;
  /** The API's limit, checked here too so a large file fails fast. */
  maxBytes: number;
  tooLarge: string;
  existingLabel: string;
  skipHint: string;
  updateHint: string;
  send: (input: ImportInput) => Promise<Report>;
  pending: boolean;
  /** What the import would add or change; it can't run with nothing. */
  changes: (report: Report) => { count: number; run: string };
  /** The counts, in words. */
  summary: (report: Report) => string;
  /** What the check found beside problems. */
  children?: (report: Report) => ReactNode;
};

/**
 * CSV import in two steps. A check comes first: it writes nothing and shows
 * the problems and what differs. What is there already is left alone unless
 * the person chooses to update it, and what changed after the check is
 * refused, not written over.
 */
export function ImportCsvDialog<Report extends ImportReport>(
  props: ImportCsvDialogProps<Report>,
) {
  const { open, onOpenChange, maxBytes } = props;
  const { t } = useTranslation();
  const ids = { csv: useId(), existing: useId() };
  const fileRef = useRef<HTMLInputElement>(null);
  const explain = usePurchasingError();
  const [csv, setCsv] = useState("");
  const [existing, setExisting] = useState<ImportMode>("skip");
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Raised by every change: a check's answer only fits the rows it was for.
  const version = useRef(0);

  useEffect(() => {
    if (!open) return;
    version.current += 1;
    setCsv("");
    setExisting("skip");
    setReport(null);
    setError(null);
  }, [open]);

  const change = (next: string) => {
    version.current += 1;
    setCsv(next);
    setReport(null);
    setError(null);
  };

  const readFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > maxBytes) {
      setError(props.tooLarge);
      return;
    }
    try {
      change(await file.text());
    } catch {
      setError(t("purchasing:suppliers.import.failed"));
    }
  };

  const send = async (dryRun: boolean) => {
    setError(null);
    const asked = version.current;
    try {
      const answer = await props.send({
        csv,
        dryRun,
        existing,
        ...(!dryRun && report ? { checkedAt: report.checkedAt } : {}),
      });
      if (dryRun && version.current !== asked) return;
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
      if (dryRun && version.current !== asked) return;
      setError(explain(caught, t("purchasing:suppliers.import.failed")));
    }
  };

  const clean = report?.dryRun === true && report.problems.length === 0;
  const changes = report ? props.changes(report) : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{props.title}</DialogTitle>
          <DialogDescription>{props.description}</DialogDescription>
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
            hint={props.columnsHint}
          >
            <Textarea
              id={ids.csv}
              value={csv}
              rows={6}
              spellCheck={false}
              className="font-mono text-xs"
              placeholder={props.header}
              onChange={(event) => change(event.target.value)}
            />
          </FormField>
          <FormField
            id={ids.existing}
            label={props.existingLabel}
            hint={existing === "update" ? props.updateHint : props.skipHint}
          >
            <OptionSelect
              id={ids.existing}
              value={existing}
              onChange={(value) => {
                version.current += 1;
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
          {report && (
            <div
              className="space-y-3 rounded-md border bg-card px-3 py-2.5 text-sm"
              aria-live="polite"
            >
              <div className="space-y-1">
                <p className="font-medium">
                  {report.dryRun
                    ? t("purchasing:suppliers.import.checked", {
                        count: report.total,
                      })
                    : t("purchasing:suppliers.import.notWritten")}
                </p>
                <p className="text-muted-foreground text-xs">
                  {props.summary(report)}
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
              {props.children?.(report)}
            </div>
          )}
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
          {clean && changes && changes.count > 0 ? (
            <Button loading={props.pending} onClick={() => void send(false)}>
              {changes.run}
            </Button>
          ) : (
            <Button
              loading={props.pending}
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

/** One list of an import's report, with its first rows. */
export function ReportList({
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

import { CircleAlert, Download, FileUp } from "lucide-react";
import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import type { OpeningImportReport } from "@/fetchers/inventory/stock";
import { useImportOpeningStock } from "@/hooks/mutations/inventory/use-stock-mutations";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { saveFile } from "@/lib/save-file";
import { toast } from "@/lib/toast";
import { inventoryErrorText, submissionKey } from "./count-errors";

/** The API's limit; checked here too so a large file fails fast. */
const MAX_IMPORT_BYTES = 2 * 1024 * 1024;
const TEMPLATE =
  "item,revision,site,location,quantity,unit,note\nP-100,,MAIN,A-01-1,250,,\nP-200,B,MAIN,,12.5,KG,Opening count\n";
/** With the Lots app: which batch or serial number, and its expiry date. */
const LOT_TEMPLATE =
  "item,revision,site,location,lot,expires_on,quantity,unit,note\nP-100,,MAIN,A-01-1,,,250,,\nP-300,,MAIN,A-01-2,B-2041,2027-06-30,40,,\n";

/**
 * Stock the workspace starts with, from a spreadsheet. The file is checked
 * first, which writes nothing; then every row is posted or none. The server
 * refuses the same rows a second time.
 */
export function OpeningImportDialog({
  workspaceId,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const ids = { file: useId(), date: useId() };
  const fileRef = useRef<HTMLInputElement>(null);
  const run = useImportOpeningStock(workspaceId);
  const withLots = useWorkspaceApps(workspaceId).isEnabled("lots");
  const [file, setFile] = useState<{ name: string; csv: string } | null>(null);
  const [postingDate, setPostingDate] = useState("");
  const [report, setReport] = useState<OpeningImportReport | null>(null);
  const [accepted, setAccepted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = useRef("");

  const reset = () => {
    setReport(null);
    setAccepted(false);
    setError(null);
    key.current = submissionKey();
  };
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setFile(null);
      setPostingDate("");
      reset();
    }
  }

  const readFile = async (chosen: File | undefined) => {
    if (!chosen) return;
    reset();
    if (chosen.size > MAX_IMPORT_BYTES) {
      setFile(null);
      setError(t("inventory:stock.import.tooLarge"));
      return;
    }
    setFile({ name: chosen.name, csv: await chosen.text() });
  };

  const send = async (dryRun: boolean) => {
    if (!file) return;
    setError(null);
    try {
      const answer = await run.mutateAsync({
        csv: file.csv,
        dryRun,
        fileName: file.name.slice(0, 200),
        ...(postingDate ? { postingDate } : {}),
        ...(dryRun
          ? {}
          : {
              idempotencyKey: key.current,
              acknowledgedWarnings: (report?.warnings ?? []).map(
                (warning) => warning.code,
              ),
            }),
      });
      setReport(answer);
      setAccepted(false);
      if (answer.committed) {
        toast.success(
          t("inventory:stock.import.done", { count: answer.total }),
        );
        onOpenChange(false);
      }
    } catch (caught) {
      setError(inventoryErrorText(caught, t("inventory:stock.import.failed")));
    }
  };

  const warnings = report?.warnings ?? [];
  const ready =
    report?.dryRun === true && report.problems.length === 0 && report.total > 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("inventory:stock.import.title")}</DialogTitle>
          <DialogDescription>
            {t("inventory:stock.import.description")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="space-y-4">
          <div className="space-y-2">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <input
                ref={fileRef}
                id={ids.file}
                type="file"
                accept=".csv,text/csv,text/plain"
                aria-label={t("inventory:stock.import.chooseFile")}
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
                {t("inventory:stock.import.chooseFile")}
              </Button>
              <span className="min-w-0 break-all text-muted-foreground text-sm">
                {file?.name ?? t("inventory:stock.import.noFile")}
              </span>
            </div>
            <p className="text-muted-foreground text-xs">
              {t("inventory:stock.import.columns")}
              {withLots && ` ${t("inventory:stock.import.lotColumns")}`}
            </p>
            <Button
              type="button"
              variant="link"
              size="xs"
              className="px-0"
              onClick={() =>
                saveFile(
                  new Blob([withLots ? LOT_TEMPLATE : TEMPLATE], {
                    type: "text/csv;charset=utf-8",
                  }),
                  "opening-stock.csv",
                )
              }
            >
              <Download aria-hidden />
              {t("inventory:stock.import.template")}
            </Button>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={ids.date}>{t("inventory:stock.import.date")}</Label>
            <Input
              id={ids.date}
              type="date"
              className="sm:max-w-48"
              value={postingDate}
              onChange={(event) => {
                setPostingDate(event.target.value);
                reset();
              }}
            />
            <p className="text-muted-foreground text-xs">
              {t("inventory:stock.import.dateHint")}
            </p>
          </div>
          {report && (
            <div
              className="space-y-2 rounded-md border bg-card px-3 py-2.5 text-sm"
              aria-live="polite"
            >
              <p className="font-medium">
                {report.problems.length > 0
                  ? report.problems.some((problem) => problem.row > 0)
                    ? t("inventory:stock.import.notWritten")
                    : t("inventory:stock.import.refused")
                  : t("inventory:stock.import.checked", {
                      count: report.total,
                    })}
              </p>
              {report.ignoredColumns.length > 0 && (
                <p className="text-muted-foreground text-xs">
                  {t("inventory:stock.import.ignored", {
                    columns: report.ignoredColumns.join(", "),
                  })}
                </p>
              )}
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
                        {problem.row > 0 && (
                          <span className="font-medium">
                            {t("inventory:stock.import.row", {
                              row: problem.row,
                            })}{" "}
                          </span>
                        )}
                        {problem.message}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {ready && warnings.length > 0 && (
                // biome-ignore lint/a11y/noLabelWithoutControl: the checkbox is inside
                <label className="flex items-start gap-2 border-border/60 border-t pt-2 text-sm">
                  <Checkbox
                    className="mt-0.5"
                    checked={accepted}
                    onCheckedChange={(checked) => setAccepted(checked === true)}
                  />
                  <span className="min-w-0">
                    {warnings.map((warning) => (
                      <span key={warning.code} className="block">
                        {warning.code === "opening_stock_exists"
                          ? t("inventory:stock.import.alreadyStocked", {
                              count: Number(warning.values?.count ?? 1),
                              items: String(warning.values?.items ?? ""),
                            })
                          : warning.message}
                      </span>
                    ))}
                  </span>
                </label>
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
            {t("common:actions.cancel")}
          </Button>
          {ready ? (
            <Button
              loading={run.isPending}
              disabled={warnings.length > 0 && !accepted}
              onClick={() => void send(false)}
            >
              {t("inventory:stock.import.run", { count: report.total })}
            </Button>
          ) : (
            <Button
              loading={run.isPending}
              disabled={!file}
              onClick={() => void send(true)}
            >
              {t("inventory:stock.import.check")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

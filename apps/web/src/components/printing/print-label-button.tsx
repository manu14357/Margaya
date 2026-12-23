import { Download, Printer, Tag } from "lucide-react";
import {
  type FormEvent,
  type ReactNode,
  useEffect,
  useId,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import type { RecordPageAction } from "@/components/record-page/record-page-shell";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  downloadLabelPdf,
  downloadLabelsPdf,
  type LabelKind,
  type PrintJob,
} from "@/fetchers/printing/printing";
import {
  usePrintLabel,
  usePrintLabels,
} from "@/hooks/mutations/printing/use-printing-mutations";
import { usePrintOptions } from "@/hooks/queries/printing/use-printing";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { errorCode } from "@/lib/ai/schedules";
import { saveFile } from "@/lib/save-file";
import { toast } from "@/lib/toast";
import { printErrorKey } from "./printing-labels";

const PDF = "__pdf__";
/** The built-in layout, when no design is the default. */
const STANDARD = "standard";

/**
 * "Print label" on a record: sends the label to the printer routed for the
 * kind and place, or downloads it as a PDF when there is no printer. With
 * `recordIds`, one label for each record, as one print.
 */
export function PrintLabelButton({
  workspaceId,
  kind,
  recordId,
  recordIds,
  fileName,
  siteId,
  workCenterId,
  label,
  size = "sm",
  variant = "outline",
  className,
}: {
  workspaceId: string;
  kind: LabelKind;
  recordId?: string;
  recordIds?: readonly string[];
  /** The PDF's name without extension, e.g. the record's number. */
  fileName?: string;
  siteId?: string | null;
  workCenterId?: string | null;
  /** The button's text; "Print label" when left out. */
  label?: string;
  size?: "xs" | "sm" | "default" | "lg";
  variant?: "outline" | "ghost";
  className?: string;
}) {
  const { t } = useTranslation();
  const { canReadPrinting, isCheckingPermissions } = useWorkspacePermission();
  const [open, setOpen] = useState(false);
  const ids = recordIds ?? (recordId ? [recordId] : []);
  if (isCheckingPermissions || !canReadPrinting() || ids.length === 0) {
    return null;
  }
  return (
    <>
      <Button
        size={size}
        variant={variant}
        className={className}
        onClick={() => setOpen(true)}
      >
        <Printer aria-hidden />
        {label ?? t("printing:print.button")}
      </Button>
      {open && (
        <PrintLabelDialog
          workspaceId={workspaceId}
          kind={kind}
          recordIds={ids}
          fileName={fileName}
          siteId={siteId ?? undefined}
          workCenterId={workCenterId ?? undefined}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

/**
 * "Print label" for a record page's actions menu: offered once the
 * workspace has a label design or a printer for this kind, so pages stay
 * as they were until printing is set up.
 */
export function useLabelPrinting({
  workspaceId,
  kind,
  recordId,
  fileName,
  siteId,
  workCenterId,
}: {
  workspaceId: string;
  kind: LabelKind;
  recordId: string;
  fileName?: string;
  siteId?: string | null;
  workCenterId?: string | null;
}): { action: RecordPageAction | null; dialog: ReactNode } {
  const { t } = useTranslation();
  const { canReadPrinting, isCheckingPermissions } = useWorkspacePermission();
  const allowed = !isCheckingPermissions && canReadPrinting();
  const options = usePrintOptions(
    workspaceId,
    kind,
    { siteId: siteId ?? undefined, workCenterId: workCenterId ?? undefined },
    allowed,
  );
  const [open, setOpen] = useState(false);
  const ready =
    allowed &&
    Boolean(
      options.data &&
        (options.data.templates.length > 0 || options.data.printers.length > 0),
    );
  return {
    action: ready
      ? {
          id: "print-label",
          label: t("printing:print.button"),
          icon: Tag,
          onSelect: () => setOpen(true),
        }
      : null,
    dialog: open ? (
      <PrintLabelDialog
        workspaceId={workspaceId}
        kind={kind}
        recordId={recordId}
        fileName={fileName}
        siteId={siteId ?? undefined}
        workCenterId={workCenterId ?? undefined}
        onClose={() => setOpen(false)}
      />
    ) : null,
  };
}

export function PrintLabelDialog({
  workspaceId,
  kind,
  recordId,
  recordIds,
  copies: initialCopies = 1,
  fileName,
  siteId,
  workCenterId,
  onClose,
}: {
  workspaceId: string;
  kind: LabelKind;
  recordId?: string;
  /** Several records: one label each, as one print or one PDF. */
  recordIds?: readonly string[];
  /** How many of each to start with. */
  copies?: number;
  fileName?: string;
  siteId?: string;
  workCenterId?: string;
  onClose: () => void;
}) {
  const ids = recordIds ?? (recordId ? [recordId] : []);
  const many = ids.length > 1;
  const { t } = useTranslation();
  const options = usePrintOptions(
    workspaceId,
    kind,
    { siteId, workCenterId },
    true,
  );
  const printOne = usePrintLabel(workspaceId);
  const printMany = usePrintLabels(workspaceId);
  const pending = printOne.isPending || printMany.isPending;
  const [templateId, setTemplateId] = useState<string | null>(null);
  const [target, setTarget] = useState<string>(PDF);
  const [copies, setCopies] = useState(String(initialCopies));
  const [downloading, setDownloading] = useState(false);
  const fieldIds = { design: useId(), printer: useId(), copies: useId() };

  const data = options.data;
  useEffect(() => {
    if (!data) return;
    setTemplateId(
      (current) =>
        current ?? data.templates.find((entry) => entry.isDefault)?.id ?? null,
    );
    setTarget(data.suggestedPrinterId ?? PDF);
  }, [data]);

  const count = Math.min(Math.max(Number.parseInt(copies, 10) || 1, 1), 500);
  const printers = data?.printers ?? [];
  const templates = data?.templates ?? [];
  const hasDefault = templates.some((entry) => entry.isDefault);
  const templateName =
    templates.find((entry) => entry.id === templateId)?.name ??
    t("printing:print.standardDesign");
  const targetName =
    target === PDF
      ? t("printing:print.downloadPdf")
      : (printers.find((entry) => entry.id === target)?.name ?? "");

  const download = async () => {
    setDownloading(true);
    try {
      const blob = many
        ? await downloadLabelsPdf(workspaceId, {
            kind,
            recordIds: [...ids],
            templateId,
            copies: count,
          })
        : await downloadLabelPdf(workspaceId, {
            kind,
            recordId: ids[0] ?? "",
            templateId,
            copies: count,
          });
      saveFile(blob, `${fileName ?? ids[0] ?? kind}.pdf`);
      onClose();
    } catch {
      toast.error(t("printing:print.downloadFailed"));
    } finally {
      setDownloading(false);
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (target === PDF) {
      void download();
      return;
    }
    const where = {
      kind,
      templateId,
      printerId: target,
      siteId: siteId ?? null,
      workCenterId: workCenterId ?? null,
      copies: count,
    };
    const callbacks = {
      onSuccess: (job: PrintJob) => {
        if (job.status === "printed") {
          toast.success(t("printing:print.sent", { printer: job.printerName }));
          onClose();
        } else {
          toast.error(t(printErrorKey(job.error)));
        }
      },
      onError: (error: unknown) =>
        toast.error(t(printErrorKey(errorCode(error)))),
    };
    if (many) printMany.mutate({ ...where, recordIds: [...ids] }, callbacks);
    else printOne.mutate({ ...where, recordId: ids[0] ?? "" }, callbacks);
  };

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>{t("printing:print.title")}</DialogTitle>
            <DialogDescription>
              {printers.length === 0 && data
                ? t("printing:print.noPrinterHint")
                : t("printing:print.description")}
              {many && (
                <span className="mt-1 block">
                  {t("printing:print.manyRecords", { count: ids.length })}
                </span>
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            {options.isError ? (
              <p className="text-destructive text-sm">
                {t("printing:loadFailed")}
              </p>
            ) : (
              <>
                {/* Without a default, the standard design is what prints
                    until one is chosen here. */}
                {(templates.length > 1 ||
                  (templates.length === 1 && !hasDefault)) && (
                  <div className="space-y-1.5">
                    <Label htmlFor={fieldIds.design}>
                      {t("printing:print.design")}
                    </Label>
                    <Select
                      value={templateId ?? STANDARD}
                      onValueChange={(value) =>
                        setTemplateId(value === STANDARD ? null : String(value))
                      }
                    >
                      <SelectTrigger id={fieldIds.design} className="w-full">
                        <SelectValue>{templateName}</SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {!hasDefault && (
                          <SelectItem value={STANDARD}>
                            {t("printing:print.standardDesign")}
                          </SelectItem>
                        )}
                        {templates.map((entry) => (
                          <SelectItem key={entry.id} value={entry.id}>
                            {entry.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
                {printers.length > 0 && (
                  <div className="space-y-1.5">
                    <Label htmlFor={fieldIds.printer}>
                      {t("printing:print.printer")}
                    </Label>
                    <Select
                      value={target}
                      onValueChange={(value) => setTarget(String(value))}
                    >
                      <SelectTrigger id={fieldIds.printer} className="w-full">
                        <SelectValue>{targetName}</SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {printers.map((entry) => (
                          <SelectItem key={entry.id} value={entry.id}>
                            {entry.name}
                          </SelectItem>
                        ))}
                        <SelectItem value={PDF}>
                          {t("printing:print.downloadPdf")}
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                )}
                <div className="flex flex-col items-start gap-1.5">
                  <Label htmlFor={fieldIds.copies}>
                    {many
                      ? t("printing:print.copiesEach")
                      : t("printing:print.copies")}
                  </Label>
                  <Input
                    id={fieldIds.copies}
                    inputMode="numeric"
                    value={copies}
                    onChange={(event) => setCopies(event.target.value)}
                    className="w-24"
                  />
                </div>
              </>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("printing:cancel")}
            </Button>
            <Button
              type="submit"
              loading={pending || downloading}
              disabled={options.isPending}
            >
              {target === PDF ? (
                <Download aria-hidden />
              ) : (
                <Printer aria-hidden />
              )}
              {target === PDF
                ? t("printing:print.downloadPdf")
                : t("printing:print.print")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

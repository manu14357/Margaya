import { FileDown } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { MenuItem } from "@/components/ui/menu";
import { downloadRecordPdf } from "@/fetchers/pdf/record-pdf";
import { cn } from "@/lib/cn";
import { HttpError } from "@/lib/http-error";
import { saveFile } from "@/lib/save-file";
import { toast } from "@/lib/toast";

// Static keys per printable document (the i18n check reads them literally).
// A record type that registers a new document on the API adds its key here.
const DOCUMENT_LABELS: Record<string, string> = {
  sheet: "pdf:ui.documents.sheet",
  bom: "pdf:ui.documents.bom",
  summary: "pdf:ui.documents.summary",
  report: "quality:report.download",
  "packing-slip": "inventory:documents.pdf.downloadPackingSlip",
  receipt: "inventory:documents.pdf.downloadReceipt",
  "issue-slip": "inventory:documents.pdf.downloadIssueSlip",
  instruction: "production:instructions.download.instruction",
  draft: "production:instructions.download.draft",
  traveler: "production:orders.traveler.print",
  request: "purchasing:quotes.actions.pdf",
  "return-slip": "service:returns.actions.slip",
  certificate: "quality:coc.download",
  balloons: "quality:drawings.actions.pdf",
};

type Props = {
  workspaceId: string;
  recordType: string;
  recordId: string;
  /** The document key the API registered for the record type. */
  document: string;
};

/**
 * Fetches a record's PDF in the reader's language and saves it. Record pages
 * whose More menu takes action descriptors use this directly:
 * `{ id: "pdf-sheet", label, icon: FileDown, onSelect: download, disabled: busy }`.
 */
export function useRecordPdfDownload({
  workspaceId,
  recordType,
  recordId,
  document,
}: Props) {
  const { t, i18n } = useTranslation();
  const [busy, setBusy] = useState(false);
  const label = DOCUMENT_LABELS[document]
    ? t(DOCUMENT_LABELS[document])
    : t("pdf:ui.download");
  const download = async () => {
    if (busy) return;
    setBusy(true);
    const pending = toast.loading(t("pdf:ui.preparing"));
    try {
      const { blob, fileName } = await downloadRecordPdf({
        workspaceId,
        recordType,
        recordId,
        document,
        locale: i18n.language,
      });
      saveFile(blob, fileName);
      toast.dismiss(pending);
    } catch (error) {
      toast.dismiss(pending);
      toast.error(
        error instanceof HttpError &&
          (error.status === 403 || error.status === 404)
          ? t("pdf:ui.forbidden")
          : t("pdf:ui.error"),
      );
    } finally {
      setBusy(false);
    }
  };
  return { label, busy, download };
}

/**
 * A toolbar button for one printable document of a record. It hides below
 * the small breakpoint, where the record's More menu offers the same action
 * (`DownloadPdfMenuItem` or `useRecordPdfDownload`).
 */
export function DownloadPdfButton(
  props: Props & { size?: "sm" | "default"; className?: string },
) {
  const { label, busy, download } = useRecordPdfDownload(props);
  return (
    <Button
      type="button"
      variant="outline"
      size={props.size ?? "sm"}
      className={cn("max-sm:hidden", props.className)}
      loading={busy}
      onClick={() => void download()}
    >
      <FileDown aria-hidden />
      {label}
    </Button>
  );
}

/** The same action as an item of a record's More menu (phones). */
export function DownloadPdfMenuItem(props: Props) {
  const { label, busy, download } = useRecordPdfDownload(props);
  return (
    <MenuItem disabled={busy} onClick={() => void download()}>
      <FileDown aria-hidden />
      {label}
    </MenuItem>
  );
}

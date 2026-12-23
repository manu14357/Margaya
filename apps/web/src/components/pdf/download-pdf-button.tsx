import { FileDown } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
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
import { Label } from "@/components/ui/label";
import { MenuItem } from "@/components/ui/menu";
import { Textarea } from "@/components/ui/textarea";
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
  "picking-list": "inventory:picking.pdf.download",
  instruction: "production:instructions.download.instruction",
  draft: "production:instructions.download.draft",
  traveler: "production:orders.traveler.print",
  request: "purchasing:quotes.actions.pdf",
  "return-slip": "service:returns.actions.slip",
  certificate: "quality:coc.download",
  balloons: "quality:drawings.actions.pdf",
  calibration: "quality:gaugePdf.download",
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
  /** `note` prints at the top of this copy only; the API never stores it. */
  const download = async (note?: string) => {
    if (busy) return false;
    setBusy(true);
    const pending = toast.loading(t("pdf:ui.preparing"));
    try {
      const { blob, fileName } = await downloadRecordPdf({
        workspaceId,
        recordType,
        recordId,
        document,
        locale: i18n.language,
        note: note?.trim() || undefined,
      });
      saveFile(blob, fileName);
      toast.dismiss(pending);
      return true;
    } catch (error) {
      toast.dismiss(pending);
      toast.error(
        error instanceof HttpError &&
          (error.status === 403 || error.status === 404)
          ? t("pdf:ui.forbidden")
          : t("pdf:ui.error"),
      );
      return false;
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

const NOTE_MAX = 1000;

/**
 * Asks for one-off text (a rush flag, a hand-over remark) and downloads the
 * document with it printed at the top. Nothing is saved on the record.
 */
export function PdfNoteDialog({
  pdf,
  onClose,
}: {
  pdf: ReturnType<typeof useRecordPdfDownload>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const noteId = useId();
  const [note, setNote] = useState("");
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (await pdf.download(note)) onClose();
  };
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>{t("pdf:ui.note.title")}</DialogTitle>
            <DialogDescription>
              {t("pdf:ui.note.description")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-1.5">
            <Label htmlFor={noteId}>{t("pdf:ui.note.label")}</Label>
            <Textarea
              id={noteId}
              value={note}
              maxLength={NOTE_MAX}
              rows={4}
              onChange={(event) => setNote(event.target.value)}
              placeholder={t("pdf:ui.note.placeholder")}
            />
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("pdf:ui.note.cancel")}
            </Button>
            <Button type="submit" loading={pdf.busy} disabled={!note.trim()}>
              <FileDown aria-hidden />
              {pdf.label}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

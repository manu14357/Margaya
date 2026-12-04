import { Copy, Download, Printer } from "lucide-react";
import { useState } from "react";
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
import { copyToClipboard } from "@/lib/copy-to-clipboard";
import { qrFileName, qrPngBlob, qrSvgMarkup } from "@/lib/qr/qr-code";
import { type QrLabel, type QrTarget, qrLabelOf } from "@/lib/qr/targets";
import { saveFile } from "@/lib/save-file";
import { toast } from "@/lib/toast";
import { LabelSheetDialog } from "./label-sheet-dialog";
import { QrCodeImage } from "./qr-code-image";

/**
 * One target's QR code: shown large, with its link, PNG and SVG downloads
 * and a printable label. Nothing about the code is sent anywhere.
 */
export function QrCodeDialog({
  target,
  open,
  onOpenChange,
}: {
  target: QrTarget | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const [printOpen, setPrintOpen] = useState(false);
  // The label sheet replaces this dialog, and keeps its code after the
  // caller lets go of the target.
  const [printLabels, setPrintLabels] = useState<QrLabel[]>([]);
  const label = target ? qrLabelOf(target, "single") : null;

  const labelSheet =
    printLabels.length > 0 ? (
      <LabelSheetDialog
        labels={printLabels}
        open={printOpen}
        onOpenChange={setPrintOpen}
      />
    ) : null;

  if (!target || !label?.url) return labelSheet;

  const openLabelSheet = () => {
    setPrintLabels([label]);
    setPrintOpen(true);
    onOpenChange(false);
  };

  const download = async (kind: "png" | "svg") => {
    try {
      const blob =
        kind === "png"
          ? await qrPngBlob(label.url)
          : new Blob([qrSvgMarkup(label.url)], { type: "image/svg+xml" });
      saveFile(blob, qrFileName(label.title, kind));
    } catch {
      toast.error(t("common:qr.downloadFailed"));
    }
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="truncate">{label.title}</DialogTitle>
            <DialogDescription>
              {target.kind === "intake-form"
                ? t("common:qr.formDescription")
                : t("common:qr.description")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-3">
            <div className="mx-auto w-full max-w-64 rounded-md border bg-white p-2">
              <QrCodeImage
                value={label.url}
                label={t("common:qr.codeAlt", { title: label.title })}
                className="h-auto w-full"
              />
            </div>
            {label.subtitle && (
              <p className="text-center text-muted-foreground text-xs">
                {label.subtitle}
              </p>
            )}
            <div className="flex items-center gap-2">
              <code className="min-w-0 flex-1 truncate rounded bg-muted px-2 py-1.5 text-xs">
                {label.url}
              </code>
              <Button
                size="sm"
                variant="outline"
                aria-label={t("common:qr.copyLink")}
                title={t("common:qr.copyLink")}
                onClick={() =>
                  void copyToClipboard(label.url).then((copied) => {
                    if (copied) toast.success(t("common:qr.linkCopied"));
                  })
                }
              >
                <Copy className="size-4" />
              </Button>
            </div>
          </DialogPanel>
          <DialogFooter className="flex-row flex-wrap gap-2 sm:justify-between">
            <div className="flex gap-2" title={t("common:qr.downloadHint")}>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void download("png")}
              >
                <Download className="size-4" />
                {t("common:qr.downloadPng")}
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void download("svg")}
              >
                <Download className="size-4" />
                {t("common:qr.downloadSvg")}
              </Button>
            </div>
            <Button size="sm" onClick={openLabelSheet}>
              <Printer className="size-4" />
              {t("common:qr.printLabel")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {labelSheet}
    </>
  );
}

// These components read the board controller while rendering. It is a
// mutable object whose identity never changes, so compiler memoisation would
// freeze those reads.
"use no memo";

import { FileUp, ImagePlus } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import type { BoardController } from "./controller";
import { cardLink, type FetchLinkPreview, insertBookmark } from "./media";

/**
 * "Add media": upload a picture or a file, or put a link card on the board.
 * Pictures and files open the browser's file picker; a link card asks the
 * server for the page's title when one isn't given.
 */
export function MediaDialog({
  open,
  onOpenChange,
  controller: c,
  imagesEnabled,
  filesEnabled,
  onPickImage,
  onPickFile,
  linkPreview,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  controller: BoardController;
  imagesEnabled: boolean;
  filesEnabled: boolean;
  onPickImage: () => void;
  onPickFile: () => void;
  linkPreview?: FetchLinkPreview;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setUrl("");
    setTitle("");
    setError(false);
    setBusy(false);
  }, [open]);

  const addLink = async () => {
    const link = cardLink(url);
    if (!link) {
      setError(true);
      return;
    }
    let cardTitle = title.trim();
    let description = "";
    if (!cardTitle && linkPreview) {
      setBusy(true);
      // A page that can't be read still makes a card, titled by its address.
      const preview = await linkPreview(link).catch(() => null);
      setBusy(false);
      cardTitle = preview?.title?.trim() ?? "";
      description = preview?.description?.trim() ?? "";
    }
    insertBookmark(c, { url: link, title: cardTitle, description }, null);
    onOpenChange(false);
  };

  const pick = (action: () => void) => {
    onOpenChange(false);
    action();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="max-w-md" data-testid="whiteboard-media-dialog">
        <form
          // A column that fits the popup, so the panel scrolls and the
          // footer's buttons stay on screen in the phone's bottom sheet.
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            void addLink();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("whiteboardEditor:media.title")}</DialogTitle>
            <DialogDescription>
              {t("whiteboardEditor:media.description")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="flex flex-col gap-4">
            {(imagesEnabled || filesEnabled) && (
              <div className="grid grid-cols-2 gap-2">
                {imagesEnabled && (
                  <Button
                    type="button"
                    variant="outline"
                    className="h-auto flex-col gap-1 py-3 sm:h-auto"
                    onClick={() => pick(onPickImage)}
                    data-testid="whiteboard-media-image"
                  >
                    <ImagePlus aria-hidden="true" />
                    {t("whiteboardEditor:media.image")}
                  </Button>
                )}
                {filesEnabled && (
                  <Button
                    type="button"
                    variant="outline"
                    className="h-auto flex-col gap-1 py-3 sm:h-auto"
                    onClick={() => pick(onPickFile)}
                    data-testid="whiteboard-media-file"
                  >
                    <FileUp aria-hidden="true" />
                    {t("whiteboardEditor:media.file")}
                  </Button>
                )}
              </div>
            )}
            {(imagesEnabled || filesEnabled) && <Separator />}
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-url`}>
                {t("whiteboardEditor:media.linkUrl")}
              </Label>
              <Input
                id={`${id}-url`}
                value={url}
                maxLength={2048}
                inputMode="url"
                placeholder="https://"
                aria-invalid={error || undefined}
                aria-describedby={error ? `${id}-error` : undefined}
                onChange={(event) => {
                  setUrl(event.target.value);
                  setError(false);
                }}
                data-testid="whiteboard-media-url"
              />
              {error && (
                <p
                  id={`${id}-error`}
                  className="text-destructive-foreground text-xs"
                >
                  {t("whiteboardEditor:media.invalid")}
                </p>
              )}
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-title`}>
                {t("whiteboardEditor:media.linkTitle")}
              </Label>
              <Input
                id={`${id}-title`}
                value={title}
                maxLength={500}
                placeholder={t("whiteboardEditor:media.linkTitlePlaceholder")}
                onChange={(event) => setTitle(event.target.value)}
                data-testid="whiteboard-media-link-title"
              />
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => onOpenChange(false)}
            >
              {t("whiteboardEditor:actions.cancel")}
            </Button>
            <Button
              type="submit"
              disabled={busy}
              data-testid="whiteboard-media-add-link"
            >
              {busy
                ? t("whiteboardEditor:media.reading")
                : t("whiteboardEditor:media.addLink")}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

import { type FormEvent, useEffect, useId, useState } from "react";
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
import { WHITEBOARD_TITLE_MAX_LENGTH } from "@/components/whiteboard/rename-whiteboard-dialog";

type NewWhiteboardDialogProps = {
  open: boolean;
  busy: boolean;
  onCreate: (title: string) => void;
  onClose: () => void;
};

/**
 * "New whiteboard" from a page: names the board before it is made, so the
 * embed and the board carry the same name from the start. A blank name
 * makes an untitled board, as the boards list would.
 */
export default function NewWhiteboardDialog({
  open,
  busy,
  onCreate,
  onClose,
}: NewWhiteboardDialogProps) {
  const { t } = useTranslation();
  const inputId = useId();
  const [value, setValue] = useState("");

  useEffect(() => {
    if (open) setValue("");
  }, [open]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    onCreate(value.trim());
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogPopup className="sm:max-w-md" data-testid="new-whiteboard-dialog">
        <form onSubmit={submit} className="flex min-h-0 flex-col">
          <DialogHeader>
            <DialogTitle>
              {t("pages:editor.whiteboardEmbed.createTitle")}
            </DialogTitle>
            <DialogDescription>
              {t("pages:editor.whiteboardEmbed.createDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="flex flex-col gap-1.5">
            <Label htmlFor={inputId}>
              {t("pages:editor.whiteboardEmbed.createLabel")}
            </Label>
            <Input
              id={inputId}
              value={value}
              maxLength={WHITEBOARD_TITLE_MAX_LENGTH}
              placeholder={t("whiteboards:list.untitled")}
              onChange={(event) => setValue(event.target.value)}
              autoFocus
            />
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("whiteboards:dialogs.cancel")}
            </Button>
            <Button type="submit" disabled={busy}>
              {t("pages:editor.whiteboardEmbed.createSubmit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

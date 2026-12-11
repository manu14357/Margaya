import { Camera, ScanLine } from "lucide-react";
import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SCAN_TARGET_ATTRIBUTE, useWedgeScan } from "@/hooks/use-wedge-scan";
import { cn } from "@/lib/cn";
import { canScanWithCamera } from "@/lib/scan/camera";
import { CameraScanDialog } from "./camera-scan-dialog";

/**
 * Where a code comes in: a scanner anywhere on the page, the camera when the
 * device can read codes, and always a field to type it in.
 */
export function ScanField({
  label,
  hint,
  onCode,
  onRestore,
  pending,
  listening = true,
  floor = false,
  className,
}: {
  /** What to scan next, in words: the field's label. */
  label: string;
  hint?: string;
  onCode: (code: string) => void;
  /** See useWedgeScan: the text of the field a scan typed into. */
  onRestore?: (text: string) => void;
  pending?: boolean;
  /** Off while a dialog is open: the scan belongs to nobody then. */
  listening?: boolean;
  /** Gloves and phones: 56 px controls. */
  floor?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [camera, setCamera] = useState(false);
  const [hasCamera] = useState(canScanWithCamera);

  const send = (code: string) => {
    const value = code.trim();
    if (!value) return;
    setText("");
    onCode(value);
  };
  useWedgeScan({ active: listening && !camera, onScan: send, onRestore });

  const tall = floor ? "h-14 sm:h-14" : undefined;
  return (
    <form
      className={cn("flex flex-col gap-1.5", className)}
      onSubmit={(event) => {
        event.preventDefault();
        send(text);
      }}
    >
      <label
        htmlFor={id}
        className={cn("font-medium", floor ? "text-base" : "text-sm")}
      >
        {label}
      </label>
      <div className="flex items-stretch gap-2">
        <span
          className="relative min-w-0 flex-1"
          {...{ [SCAN_TARGET_ATTRIBUTE]: "" }}
        >
          <ScanLine
            aria-hidden
            className={cn(
              "-translate-y-1/2 pointer-events-none absolute start-3 top-1/2 z-10 text-muted-foreground",
              floor ? "size-5" : "size-4",
            )}
          />
          <Input
            ref={inputRef}
            id={id}
            type="text"
            value={text}
            maxLength={512}
            autoComplete="off"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="go"
            placeholder={t("inventory:scan.field.placeholder")}
            aria-describedby={hint ? `${id}-hint` : undefined}
            onChange={(event) => setText(event.target.value)}
            className={cn(
              "[&_[data-slot=input]]:ps-9",
              floor &&
                "h-14 text-lg sm:text-lg [&_[data-slot=input]]:h-full [&_[data-slot=input]]:ps-11 sm:[&_[data-slot=input]]:h-full",
            )}
          />
        </span>
        <Button
          type="submit"
          variant="outline"
          size={floor ? "xl" : "default"}
          className={cn("shrink-0", tall)}
          loading={pending}
          disabled={!text.trim() && !pending}
        >
          {t("inventory:scan.field.find")}
        </Button>
        {hasCamera && (
          <Button
            type="button"
            variant="outline"
            size={floor ? "icon-xl" : "icon"}
            className={cn("shrink-0", floor && "size-14 sm:size-14")}
            aria-label={t("inventory:scan.field.camera")}
            title={t("inventory:scan.field.camera")}
            onClick={() => setCamera(true)}
          >
            <Camera aria-hidden />
          </Button>
        )}
      </div>
      {hint && (
        <p id={`${id}-hint`} className="text-muted-foreground text-sm">
          {hint}
        </p>
      )}
      <CameraScanDialog open={camera} onOpenChange={setCamera} onCode={send} />
    </form>
  );
}

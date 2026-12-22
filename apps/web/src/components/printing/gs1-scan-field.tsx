import { ScanBarcode } from "lucide-react";
import { type KeyboardEvent, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { readGs1, type ScanGs1 } from "@/fetchers/scan/resolve-scan";

/**
 * "Scan a GS1 label": a scanner (or someone typing "(01)…(10)…") fills in
 * what the label carries. Read on Enter, which never submits the form
 * around it, so a scanner's Enter only reads the code.
 */
export function Gs1ScanField({
  workspaceId,
  onRead,
  disabled,
}: {
  workspaceId: string;
  onRead: (gs1: ScanGs1) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [text, setText] = useState("");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const read = async () => {
    const code = text.replace(/^[\s]+|[\s]+$/g, "");
    if (!code || pending) return;
    setPending(true);
    setMessage(null);
    try {
      const gs1 = await readGs1(workspaceId, code);
      if (!gs1) {
        setMessage(t("printing:gs1.notGs1"));
        return;
      }
      setText("");
      onRead(gs1);
      if (gs1.gtin && !gs1.itemId) {
        setMessage(t("printing:gs1.noItem", { gtin: gs1.gtin }));
      }
    } catch {
      setMessage(t("printing:gs1.failed"));
    } finally {
      setPending(false);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    void read();
  };

  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id} className="flex items-center gap-1.5">
        <ScanBarcode aria-hidden className="size-4 text-muted-foreground" />
        {t("printing:gs1.label")}
      </Label>
      <Input
        id={id}
        value={text}
        autoComplete="off"
        spellCheck={false}
        inputMode="text"
        disabled={disabled || pending}
        placeholder={t("printing:gs1.placeholder")}
        aria-describedby={`${id}-hint`}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={onKeyDown}
        onBlur={() => void read()}
      />
      <p
        id={`${id}-hint`}
        role={message ? "status" : undefined}
        className={
          message
            ? "text-warning-foreground text-xs"
            : "text-muted-foreground text-xs"
        }
      >
        {message ?? t("printing:gs1.hint")}
      </p>
    </div>
  );
}

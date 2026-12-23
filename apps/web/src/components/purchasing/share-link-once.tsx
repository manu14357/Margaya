import { Check, Copy } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/lib/toast";

/** A link the API answered once, with Copy. It can't be shown again. */
export function ShareLinkOnce({ url, label }: { url: string; label: string }) {
  const { t } = useTranslation();
  const id = useId();
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      toast.success(t("purchasing:links.copied"));
    } catch {
      toast.error(t("purchasing:links.copyFailed"));
    }
  };

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="font-medium text-foreground text-xs">
        {label}
      </label>
      <div className="flex min-w-0 gap-2">
        <Input
          id={id}
          readOnly
          value={url}
          className="min-w-0 flex-1 font-mono text-xs"
          onFocus={(event) => event.currentTarget.select()}
        />
        <Button variant="outline" onClick={copy}>
          {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
          {copied
            ? t("purchasing:links.copiedShort")
            : t("purchasing:links.copy")}
        </Button>
      </div>
    </div>
  );
}

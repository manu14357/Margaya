import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Input } from "@/components/ui/input";
import type { LotSettings } from "@/fetchers/lot/settings";
import { toast } from "@/lib/toast";

// Shared by the Lots settings and an item's own.

export function useExpiredPolicyLabels(): Record<
  LotSettings["expiredPolicy"],
  string
> {
  const { t } = useTranslation();
  return {
    block: t("lots:settings.expired.block"),
    block_with_reason: t("lots:settings.expired.reason"),
    warn: t("lots:settings.expired.warn"),
  };
}

/** A number of days, saved on Enter or on leaving the field. */
export function DaysInput({
  id,
  value,
  onSave,
  min = 0,
  max = 3_650,
  optional = false,
  disabled,
}: {
  id: string;
  value: number | null;
  onSave: (days: number | null) => void;
  min?: number;
  max?: number;
  /** Empty is an answer too: null. */
  optional?: boolean;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const saved = value === null ? "" : String(value);
  const [text, setText] = useState(saved);
  useEffect(() => setText(saved), [saved]);
  const commit = () => {
    const typed = text.trim();
    if (typed === saved) return;
    if (!typed) {
      if (optional) onSave(null);
      else setText(saved);
      return;
    }
    const days = Number(typed);
    if (!/^\d+$/.test(typed) || days < min || days > max) {
      toast.error(t("lots:settings.daysInvalid", { min, max }));
      setText(saved);
      return;
    }
    onSave(days);
  };
  return (
    <span className="flex items-center gap-2">
      <Input
        id={id}
        className="w-24"
        inputMode="numeric"
        autoComplete="off"
        disabled={disabled}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
        }}
      />
      <span className="text-muted-foreground text-sm">
        {t("lots:settings.days")}
      </span>
    </span>
  );
}

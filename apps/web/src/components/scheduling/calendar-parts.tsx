import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/cn";
import { HttpError } from "@/lib/http-error";
import { weekdayNames } from "@/lib/recurrence";
import { toast } from "@/lib/toast";

// What the hours of the workspace and of a site are edited with. Each change
// saves at once, like the other settings.

/** Says "Saved", or that it didn't work. */
export function useSaved() {
  const { t } = useTranslation();
  return {
    onSuccess: () => toast.success(t("scheduling:settings.saved")),
    onError: (caught: unknown) =>
      toast.error(
        caught instanceof HttpError && caught.status === 422
          ? t("scheduling:settings.holidays.tooMany")
          : t("scheduling:settings.failed"),
      ),
  };
}

/** Seven toggles, Sunday first. At least one day stays on. */
export function WeekdayToggles({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string;
  value: readonly number[];
  disabled?: boolean;
  onChange: (days: number[]) => void;
}) {
  const { i18n } = useTranslation();
  const short = weekdayNames(i18n.resolvedLanguage);
  const long = weekdayNames(i18n.resolvedLanguage, "long");
  const toggle = (day: number) => {
    const on = value.includes(day);
    if (on && value.length === 1) return;
    onChange(
      on
        ? value.filter((one) => one !== day)
        : [...value, day].sort((a, b) => a - b),
    );
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset would break the settings row's grid.
    <div role="group" aria-label={label} className="flex flex-wrap gap-1">
      {short.map((name, day) => {
        const on = value.includes(day);
        return (
          <button
            key={long[day]}
            type="button"
            aria-pressed={on}
            aria-label={long[day]}
            disabled={disabled}
            onClick={() => toggle(day)}
            className={cn(
              "h-8 min-w-10 touch-manipulation rounded-md border px-1.5 text-xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 pointer-coarse:h-10",
              on
                ? "border-primary bg-primary text-primary-foreground"
                : "border-input bg-background text-foreground hover:bg-accent",
            )}
          >
            {name}
          </button>
        );
      })}
    </div>
  );
}

/** From and until. An end at or before the start is on the next day. */
export function TimeRange({
  idBase,
  start,
  end,
  disabled,
  onChange,
}: {
  idBase: string;
  start: string;
  end: string;
  disabled?: boolean;
  onChange: (change: { dayStart?: string; dayEnd?: string }) => void;
}) {
  const { t } = useTranslation();
  const field = (
    which: "dayStart" | "dayEnd",
    label: string,
    value: string,
  ) => (
    <TimeField
      id={`${idBase}-${which}`}
      label={label}
      value={value}
      disabled={disabled}
      onCommit={(next) => onChange({ [which]: next })}
    />
  );
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      {field("dayStart", t("scheduling:settings.hours.from"), start)}
      <span aria-hidden className="text-muted-foreground text-sm">
        –
      </span>
      {field("dayEnd", t("scheduling:settings.hours.until"), end)}
      {end <= start && (
        <span className="text-muted-foreground text-xs">
          {t("scheduling:settings.hours.nextDay")}
        </span>
      )}
    </div>
  );
}

/** Saves when the field is left, not at every key. */
function TimeField({
  id,
  label,
  value,
  disabled,
  onCommit,
}: {
  id: string;
  label: string;
  value: string;
  disabled?: boolean;
  onCommit: (value: string) => void;
}) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const commit = () => {
    if (!text) setText(value);
    else if (text !== value) onCommit(text);
  };
  return (
    <Input
      id={id}
      type="time"
      aria-label={label}
      className="w-32"
      value={text}
      disabled={disabled}
      onChange={(event) => setText(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") commit();
      }}
    />
  );
}

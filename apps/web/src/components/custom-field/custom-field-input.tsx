import { CalendarClock, ChevronDown, Sigma } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import CustomFieldValue, {
  SafeLink,
  usePersonName,
} from "@/components/custom-field/custom-field-value";
import CustomFieldValuePicker from "@/components/project/custom-field-value-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { safeLinkHref } from "@/lib/custom-field/values";
import { customFieldValueLabel } from "@/lib/task-query/custom-field-value";
import { cn } from "@/lib/utils";

/** The types this control edits; the older ones keep their own inputs. */
export const EXTRA_INPUT_TYPES: readonly string[] = [
  "multi_select",
  "person",
  "url",
  "datetime",
  "formula",
];

type InputField = {
  id: string;
  name: string;
  type: string;
  required: boolean;
  options: unknown;
};

type CustomFieldInputProps = {
  field: InputField;
  value: string;
  projectId: string;
  disabled?: boolean;
  /** Every change, for the form's own state. */
  onChange: (value: string) => void;
  /** A finished change worth saving (a pick, or leaving the link box). */
  onCommit?: (value: string) => void;
  /** Id of the control, for its label's htmlFor. */
  inputId?: string;
};

/**
 * Task forms' editor for multi-select, person, link, date and time, and
 * formula values (a formula only shows what the server computed).
 */
export default function CustomFieldInput({
  field,
  value,
  projectId,
  disabled,
  onChange,
  onCommit,
  inputId,
}: CustomFieldInputProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const personName = usePersonName(field.type === "person" ? projectId : null);

  if (field.type === "formula") {
    return (
      <div
        id={inputId}
        className="flex h-9 w-full items-center gap-2 rounded-md border border-input bg-muted/40 px-3 text-sm"
      >
        <Sigma
          className="size-4 shrink-0 text-muted-foreground"
          aria-hidden="true"
        />
        {value ? (
          <CustomFieldValue type="formula" value={value} />
        ) : (
          <span className="text-muted-foreground">
            {t("tasks:customFieldValue.noValue")}
          </span>
        )}
        <span className="ml-auto text-muted-foreground text-xs">
          {t("tasks:customFieldValue.calculated")}
        </span>
      </div>
    );
  }

  if (field.type === "url") {
    const href = safeLinkHref(value);
    return (
      <div className="flex w-full items-center gap-1">
        <Input
          id={inputId}
          type="url"
          inputMode="url"
          value={value}
          maxLength={2048}
          disabled={disabled}
          placeholder={t("tasks:customFieldValue.urlPlaceholder")}
          aria-invalid={Boolean(value.trim()) && !href}
          onChange={(event) => onChange(event.target.value)}
          onBlur={() => onCommit?.(value.trim())}
          className="h-9 w-full bg-background text-sm"
        />
        {href && (
          <SafeLink value={value} className="shrink-0 px-1">
            <span className="sr-only">
              {t("tasks:customFieldValue.openLink", { name: field.name })}
            </span>
          </SafeLink>
        )}
      </div>
    );
  }

  const label = value
    ? customFieldValueLabel(field.type, value, t, personName)
    : "";
  const placeholder =
    field.type === "person"
      ? t("tasks:customFieldValue.choosePeople")
      : field.type === "datetime"
        ? t("tasks:customFieldValue.pickDateTime")
        : t("tasks:customFieldValue.chooseOptions");

  const select = (next: string) => {
    onChange(next);
    onCommit?.(next);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            id={inputId}
            type="button"
            variant="outline"
            disabled={disabled}
            aria-label={`${field.name}: ${label || placeholder}`}
            className={cn(
              "h-auto min-h-9 w-full justify-between gap-2 bg-background text-left text-sm font-normal",
              !label && "text-muted-foreground",
            )}
          >
            {field.type === "datetime" && (
              <CalendarClock
                className="size-4 shrink-0 opacity-70"
                aria-hidden="true"
              />
            )}
            <span className="flex-1 whitespace-normal break-words">
              {label || placeholder}
            </span>
            <ChevronDown
              className="size-4 shrink-0 opacity-60"
              aria-hidden="true"
            />
          </Button>
        }
      />
      <PopoverContent
        align="start"
        className={field.type === "datetime" ? "w-auto p-0" : "w-64 p-0"}
      >
        <CustomFieldValuePicker
          field={field}
          value={value}
          projectId={projectId}
          onSelect={(next) => {
            if (field.type === "datetime") setOpen(false);
            select(next);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

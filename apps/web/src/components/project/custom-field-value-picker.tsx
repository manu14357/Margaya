import { format, isValid, parseISO } from "date-fns";
import { Check, X } from "lucide-react";
import { lazy, Suspense, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import useProjectAudience from "@/hooks/queries/project/use-project-audience";
import {
  datetimeFromParts,
  datetimeParts,
  isMultiValueType,
  parseMultiValue,
  toggleMultiValue,
} from "@/lib/custom-field/values";
import { customFieldOptions } from "@/lib/task-query/custom-field-value";

// The custom-field slots are registered at startup, so a static import put the
// date picker library on every first page load; it loads with a date field.
const Calendar = lazy(() =>
  import("@/components/ui/calendar").then(({ Calendar }) => ({
    default: Calendar,
  })),
);

// The popover measures its width when it opens, so the first open, before the
// calendar has loaded, needs a stand-in of the calendar's size; with nothing
// there the popover stays narrow and cuts off the end of the week.
const CALENDAR_FALLBACK = (
  <div aria-hidden="true" className="h-[266px] w-[260px]" />
);

type PickerField = {
  type: string;
  required: boolean;
  options: unknown;
};

type CustomFieldValuePickerProps = {
  field: PickerField;
  /** The current value; "" when there is none or the selection differs. */
  value: string;
  onSelect: (value: string) => void;
  /** The task's project, whose people a person field offers. */
  projectId?: string;
};

/**
 * Multi-select and person pickers toggle one entry per click and stay open;
 * every other picker is done after one choice.
 */
export function pickerStaysOpen(type: string | undefined): boolean {
  return isMultiValueType(type);
}

type Choice = { value: string; label: string };

function ClearButton({ onSelect }: { onSelect: (value: string) => void }) {
  const { t } = useTranslation();
  return (
    <Button
      variant="ghost"
      size="sm"
      className="w-full justify-start gap-2 rounded-none text-muted-foreground"
      onClick={() => onSelect("")}
    >
      <X className="size-4" />
      {t("tasks:customFieldValue.clear")}
    </Button>
  );
}

/** A day and a time, saved together with Apply. */
export function DateTimePicker({
  value,
  onSelect,
  clearable,
}: {
  value: string;
  onSelect: (value: string) => void;
  clearable: boolean;
}) {
  const { t } = useTranslation();
  const timeId = useId();
  const initial = datetimeParts(value);
  const [day, setDay] = useState<Date | null>(initial.day);
  const [time, setTime] = useState(initial.time || "09:00");
  return (
    <div>
      <Suspense fallback={CALENDAR_FALLBACK}>
        <Calendar
          mode="single"
          selected={day ?? undefined}
          onSelect={(date) => setDay(date ?? null)}
          captionLayout="dropdown"
        />
      </Suspense>
      <div className="flex items-end gap-2 border-border border-t p-2">
        <div className="grid flex-1 gap-1">
          <label
            htmlFor={timeId}
            className="text-muted-foreground text-xs font-medium"
          >
            {t("tasks:customFieldValue.time")}
          </label>
          <Input
            id={timeId}
            type="time"
            value={time}
            onChange={(event) => setTime(event.target.value)}
            className="h-8"
          />
        </div>
        <Button
          size="sm"
          disabled={!day}
          onClick={() => {
            if (day) onSelect(datetimeFromParts(day, time));
          }}
        >
          {t("tasks:customFieldValue.apply")}
        </Button>
      </div>
      {clearable && (
        <div className="border-border border-t">
          <ClearButton onSelect={onSelect} />
        </div>
      )}
    </div>
  );
}

/** Checkable entries: a multi-select's options or a project's people. */
function MultiChoiceList({
  choices,
  value,
  order,
  removedLabel,
  onSelect,
  clearable,
  emptyLabel,
}: {
  choices: Choice[];
  value: string;
  order?: readonly string[];
  removedLabel: (entry: string) => string;
  onSelect: (value: string) => void;
  clearable: boolean;
  emptyLabel?: string;
}) {
  const selected = parseMultiValue(value);
  // Entries no longer offered (a removed option, a member who left) stay
  // listed while the task holds them, so they can be taken off.
  const stale = selected
    .filter((entry) => !choices.some((choice) => choice.value === entry))
    .map((entry) => ({ value: entry, label: removedLabel(entry) }));
  const all = [...choices, ...stale];
  return (
    <div className="max-h-64 overflow-y-auto py-1">
      {all.length === 0 && emptyLabel && (
        <p className="px-3 py-1.5 text-muted-foreground text-xs">
          {emptyLabel}
        </p>
      )}
      {all.map((choice) => {
        const checked = selected.includes(choice.value);
        return (
          <Button
            key={choice.value}
            variant="ghost"
            size="sm"
            aria-pressed={checked}
            className="w-full justify-between gap-2 rounded-none font-normal"
            onClick={() =>
              onSelect(toggleMultiValue(value, choice.value, order))
            }
          >
            <span className="truncate">{choice.label}</span>
            {checked && <Check className="size-4 shrink-0" />}
          </Button>
        );
      })}
      {clearable && selected.length > 0 && (
        <div className="mt-1 border-border border-t pt-1">
          <ClearButton onSelect={onSelect} />
        </div>
      )}
    </div>
  );
}

function PersonChoices({
  projectId,
  value,
  onSelect,
  clearable,
}: {
  projectId?: string;
  value: string;
  onSelect: (value: string) => void;
  clearable: boolean;
}) {
  const { t } = useTranslation();
  const { data: people } = useProjectAudience(projectId);
  return (
    <MultiChoiceList
      choices={(people ?? []).map((person) => ({
        value: person.id,
        label: person.name,
      }))}
      value={value}
      removedLabel={() => t("tasks:customFieldValue.formerMember")}
      onSelect={onSelect}
      clearable={clearable}
      emptyLabel={t("tasks:customFieldValue.noPeople")}
    />
  );
}

/**
 * Picks a value from a closed list: a dropdown's options (one or several),
 * true or false, people, a day, or a day and time. Used inside popovers by
 * spreadsheet cells, task details and the bulk toolbar. Clearing selects "",
 * which required fields don't offer.
 */
export default function CustomFieldValuePicker({
  field,
  value,
  onSelect,
  projectId,
}: CustomFieldValuePickerProps) {
  const { t } = useTranslation();
  const clearable = !field.required;

  if (field.type === "date") {
    const selected = value && isValid(parseISO(value)) ? parseISO(value) : null;
    return (
      <div>
        <Suspense fallback={CALENDAR_FALLBACK}>
          <Calendar
            mode="single"
            selected={selected ?? undefined}
            onSelect={(date) => {
              if (date) onSelect(format(date, "yyyy-MM-dd"));
            }}
            captionLayout="dropdown"
          />
        </Suspense>
        {clearable && (
          <div className="border-border border-t">
            <ClearButton onSelect={onSelect} />
          </div>
        )}
      </div>
    );
  }

  if (field.type === "datetime") {
    return (
      <DateTimePicker value={value} onSelect={onSelect} clearable={clearable} />
    );
  }

  if (field.type === "person") {
    return (
      <PersonChoices
        projectId={projectId}
        value={value}
        onSelect={onSelect}
        clearable={clearable}
      />
    );
  }

  if (field.type === "multi_select") {
    const options = customFieldOptions(field.options);
    return (
      <MultiChoiceList
        choices={options.map((option) => ({ value: option, label: option }))}
        value={value}
        order={options}
        removedLabel={(entry) =>
          t("tasks:customFieldValue.removedOption", { value: entry })
        }
        onSelect={onSelect}
        clearable={clearable}
      />
    );
  }

  const choices: Choice[] =
    field.type === "boolean"
      ? [
          { value: "true", label: t("tasks:customFieldValue.true") },
          { value: "false", label: t("tasks:customFieldValue.false") },
        ]
      : customFieldOptions(field.options).map((option) => ({
          value: option,
          label: option,
        }));
  const isRemoved =
    field.type === "dropdown" &&
    value !== "" &&
    !choices.some((choice) => choice.value === value);

  return (
    <div className="max-h-64 overflow-y-auto py-1">
      {choices.map((choice) => (
        <Button
          key={choice.value}
          variant="ghost"
          size="sm"
          aria-pressed={choice.value === value}
          className="w-full justify-between gap-2 rounded-none font-normal"
          onClick={() => onSelect(choice.value)}
        >
          <span className="truncate">{choice.label}</span>
          {choice.value === value && <Check className="size-4 shrink-0" />}
        </Button>
      ))}
      {isRemoved && (
        <p className="px-3 py-1.5 text-muted-foreground text-xs">
          {t("tasks:customFieldValue.removedOption", { value })}
        </p>
      )}
      {clearable && (
        <div className="mt-1 border-border border-t pt-1">
          <ClearButton onSelect={onSelect} />
        </div>
      )}
    </div>
  );
}

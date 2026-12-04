import { type ReactElement, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import CustomFieldValue, {
  SafeLink,
  usePersonName,
} from "@/components/custom-field/custom-field-value";
import CustomFieldValuePicker, {
  pickerStaysOpen,
} from "@/components/project/custom-field-value-picker";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import useSetCustomFieldValue from "@/hooks/mutations/custom-field/use-set-custom-field-value";
import { safeLinkHref } from "@/lib/custom-field/values";
import {
  customFieldOptions,
  customFieldValueLabel,
} from "@/lib/task-query/custom-field-value";
import { toast } from "@/lib/toast";
import type { TaskQueryMeta, TaskQueryRow } from "@/types/task-query";
import { CellButton, LazyEditor, Plain } from "./spreadsheet-cell";

type Field = TaskQueryMeta["customFields"][number];

/** Typed values edit in place: Enter or leaving saves, Escape cancels. */
function InlineValueEditor({
  field,
  value,
  display,
  onSave,
}: {
  field: Field;
  value: string;
  display: string;
  onSave: (next: string) => void;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<string | null>(null);
  const label = t("tasks:customFieldValue.edit", { name: field.name });

  if (draft === null) {
    return (
      <CellButton aria-label={label} onClick={() => setDraft(value)}>
        <span className="truncate">{display}</span>
      </CellButton>
    );
  }

  const commit = () => {
    onSave(draft);
    setDraft(null);
  };

  return (
    <Input
      autoFocus
      aria-label={label}
      value={draft}
      type={
        field.type === "number"
          ? "number"
          : field.type === "url"
            ? "url"
            : "text"
      }
      className="h-8 rounded-none border-0 px-2 text-sm"
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") commit();
        if (event.key === "Escape") {
          event.stopPropagation();
          setDraft(null);
        }
      }}
    />
  );
}

/**
 * Closed value lists, people and dates pick from a popover. Multi-select and
 * person pickers save each toggle and stay open.
 */
function PickerEditor({
  field,
  value,
  projectId,
  trigger,
  onSave,
}: {
  field: Field;
  value: string;
  projectId: string;
  trigger: ReactElement;
  onSave: (next: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const wide = field.type === "date" || field.type === "datetime";
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={trigger} />
      <PopoverContent
        align="start"
        className={wide ? "w-auto p-0" : "w-56 p-0"}
      >
        <CustomFieldValuePicker
          field={{ ...field, options: customFieldOptions(field.options) }}
          value={value}
          projectId={projectId}
          onSelect={(next) => {
            if (!pickerStaysOpen(field.type)) setOpen(false);
            onSave(next);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

/** A custom field value in the spreadsheet, editable in place. */
export default function CustomFieldCell({
  row,
  fieldId,
  meta,
  canEdit,
}: {
  row: TaskQueryRow;
  fieldId: string;
  meta: TaskQueryMeta;
  canEdit: boolean;
}) {
  const { t } = useTranslation();
  const { mutate: setValue } = useSetCustomFieldValue();
  const field = meta.customFields.find((entry) => entry.id === fieldId);
  const stored =
    row.customFieldValues?.find((entry) => entry.fieldId === fieldId)?.value ??
    "";

  // Shows a save at once; the refetched row then takes over.
  const [pending, setPending] = useState<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: stored is the trigger
  useEffect(() => setPending(null), [stored]);
  const value = pending ?? stored;
  const personName = usePersonName(
    field?.type === "person" ? row.projectId : null,
  );
  const display = customFieldValueLabel(field?.type, value, t, personName);

  // A formula is computed by the server, so it never edits in place.
  if (!field || !canEdit || field.type === "formula") {
    return (
      <Plain>
        <CustomFieldValue
          type={field?.type}
          value={value}
          projectId={row.projectId}
        />
      </Plain>
    );
  }

  const save = (next: string) => {
    const trimmed = next.trim();
    if (trimmed === value) return;
    setPending(trimmed);
    setValue(
      {
        taskId: row.id,
        fieldId,
        value: trimmed,
        projectId: row.projectId,
      },
      {
        onError: (error) => {
          setPending(null);
          toast.error(error.message || t("tasks:customFieldValue.saveError"));
        },
      },
    );
  };

  if (field.type === "text" || field.type === "number") {
    return (
      <InlineValueEditor
        field={field}
        value={value}
        display={display}
        onSave={save}
      />
    );
  }

  if (field.type === "url") {
    // The address edits in place; the icon beside it opens it.
    return (
      <div className="flex min-w-0 items-center">
        <div className="min-w-0 flex-1">
          <InlineValueEditor
            field={field}
            value={value}
            display={display}
            onSave={save}
          />
        </div>
        {safeLinkHref(value) && (
          <SafeLink value={value} className="shrink-0 px-1.5">
            <span className="sr-only">
              {t("tasks:customFieldValue.openLink", { name: field.name })}
            </span>
          </SafeLink>
        )}
      </div>
    );
  }

  return (
    <LazyEditor
      display={
        display ? (
          <span className="truncate">{display}</span>
        ) : (
          <span className="sr-only">
            {t("tasks:customFieldValue.edit", { name: field.name })}
          </span>
        )
      }
      editable
      renderEditor={(trigger) => (
        <PickerEditor
          field={field}
          value={value}
          projectId={row.projectId}
          trigger={trigger}
          onSave={save}
        />
      )}
    />
  );
}

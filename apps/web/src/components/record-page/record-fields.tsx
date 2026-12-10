import { ExternalLink, Pencil } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  errorText,
  OptionSelect,
  PropertyRow,
  RecordSection,
} from "@/components/maintenance/maintenance-common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type { RecordFieldWithValue } from "@/fetchers/record-field/record-fields";
import { useSetRecordFieldValues } from "@/hooks/mutations/record-file/use-record-service-mutations";
import { useRecordFieldValues } from "@/hooks/queries/record-file/use-record-services";
import { formatNumber } from "@/lib/format";
import { formatCalendarDate } from "@/lib/recurrence";
import { toast } from "@/lib/toast";

// A record's custom fields (defined per record type under the app's
// settings): read as property rows, edited together in one dialog. Nothing
// shows while the record type has no fields.

export type RecordFieldsProps = {
  workspaceId: string;
  recordType: string;
  recordId: string;
  canEdit?: boolean;
  /** The section's heading; "Custom fields" when left out. */
  title?: string;
};

/** A multi-select value (a JSON array) as its options. */
export function listValue(value: string | null): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed)
      ? parsed.filter((entry): entry is string => typeof entry === "string")
      : [];
  } catch {
    return [];
  }
}

/** The changed values only; "" clears a field. */
export function changedFieldValues(
  fields: readonly RecordFieldWithValue[],
  draft: Record<string, string>,
): Record<string, string | null> {
  const changed: Record<string, string | null> = {};
  for (const field of fields) {
    const next = draft[field.id] ?? "";
    if (next !== (field.value ?? ""))
      changed[field.id] = next === "" ? null : next;
  }
  return changed;
}

function FieldValue({ field }: { field: RecordFieldWithValue }) {
  const { t } = useTranslation();
  const empty = (
    <span className="text-muted-foreground">{t("records:fields.empty")}</span>
  );
  if (field.value === null || field.value === "") {
    return field.type === "boolean" ? t("records:fields.no") : empty;
  }
  switch (field.type) {
    case "number":
      return (
        <span className="tabular-nums">
          {formatNumber(Number(field.value))}
        </span>
      );
    case "date":
      return <>{formatCalendarDate(field.value)}</>;
    case "boolean":
      return (
        <>
          {field.value === "true"
            ? t("records:fields.yes")
            : t("records:fields.no")}
        </>
      );
    case "multi_select": {
      const items = listValue(field.value);
      if (items.length === 0) return empty;
      return (
        <>
          {items.map((item) => (
            <Badge key={item} variant="outline" size="sm">
              {item}
            </Badge>
          ))}
        </>
      );
    }
    case "url":
      return (
        <a
          href={field.value}
          target="_blank"
          rel="noopener noreferrer nofollow"
          className="inline-flex min-w-0 items-center gap-1 text-primary underline-offset-2 hover:underline"
        >
          <span className="truncate">
            {field.value.replace(/^https?:\/\//, "")}
          </span>
          <ExternalLink aria-hidden className="size-3 shrink-0" />
        </a>
      );
    default:
      return <span className="whitespace-pre-wrap">{field.value}</span>;
  }
}

function FieldInput({
  field,
  value,
  onChange,
}: {
  field: RecordFieldWithValue;
  value: string;
  onChange: (value: string) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const label = (
    <Label htmlFor={id}>
      {field.name}
      {field.required && (
        <span className="text-destructive-foreground" aria-hidden>
          *
        </span>
      )}
    </Label>
  );
  switch (field.type) {
    case "boolean":
      return (
        <div className="flex items-center justify-between gap-3">
          {label}
          <Switch
            id={id}
            checked={value === "true"}
            onCheckedChange={(checked) => onChange(checked ? "true" : "")}
          />
        </div>
      );
    case "dropdown":
      return (
        <div className="space-y-1.5">
          {label}
          <OptionSelect
            id={id}
            value={value || null}
            noneLabel={t("records:fields.none")}
            onChange={(next) => onChange(next ?? "")}
            options={field.options.map((option) => ({
              value: option,
              label: option,
            }))}
          />
        </div>
      );
    case "multi_select": {
      const chosen = listValue(value);
      return (
        <fieldset className="space-y-1.5">
          <legend className="font-medium text-sm">{field.name}</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {field.options.map((option) => {
              const optionId = `${id}-${option}`;
              return (
                <span key={option} className="flex items-center gap-2">
                  <Checkbox
                    id={optionId}
                    checked={chosen.includes(option)}
                    onCheckedChange={(checked) => {
                      const next = checked
                        ? [...chosen, option]
                        : chosen.filter((entry) => entry !== option);
                      onChange(next.length > 0 ? JSON.stringify(next) : "");
                    }}
                  />
                  <Label htmlFor={optionId} className="font-normal">
                    {option}
                  </Label>
                </span>
              );
            })}
          </div>
        </fieldset>
      );
    }
    case "text":
      return (
        <div className="space-y-1.5">
          {label}
          <Textarea
            id={id}
            value={value}
            maxLength={2000}
            rows={2}
            required={field.required}
            onChange={(event) => onChange(event.target.value)}
          />
        </div>
      );
    default:
      return (
        <div className="space-y-1.5">
          {label}
          <Input
            id={id}
            type={
              field.type === "number"
                ? "number"
                : field.type === "date"
                  ? "date"
                  : "url"
            }
            step={field.type === "number" ? "any" : undefined}
            inputMode={field.type === "number" ? "decimal" : undefined}
            value={value}
            required={field.required}
            onChange={(event) => onChange(event.target.value)}
          />
        </div>
      );
  }
}

function FieldsDialog({
  fields,
  open,
  onOpenChange,
  onSave,
  pending,
}: {
  fields: readonly RecordFieldWithValue[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: (values: Record<string, string | null>) => void;
  pending: boolean;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!open) return;
    setDraft(
      Object.fromEntries(fields.map((field) => [field.id, field.value ?? ""])),
    );
  }, [open, fields]);
  const changed = changedFieldValues(fields, draft);
  const dirty = Object.keys(changed).length > 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            if (dirty) onSave(changed);
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("records:fields.editTitle")}</DialogTitle>
            <DialogDescription>
              {t("records:fields.editDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            {fields.map((field) => (
              <FieldInput
                key={field.id}
                field={field}
                value={draft[field.id] ?? ""}
                onChange={(value) =>
                  setDraft((current) => ({ ...current, [field.id]: value }))
                }
              />
            ))}
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => onOpenChange(false)}
            >
              {t("common:actions.cancel")}
            </Button>
            <Button type="submit" loading={pending} disabled={!dirty}>
              {t("records:actions.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function RecordFields({
  workspaceId,
  recordType,
  recordId,
  canEdit = true,
  title,
}: RecordFieldsProps) {
  const { t } = useTranslation();
  const headingId = useId();
  const ref = { workspaceId, recordType, recordId };
  const { data, isLoading, isError } = useRecordFieldValues(ref);
  const save = useSetRecordFieldValues(ref);
  const [editing, setEditing] = useState(false);

  if (isLoading) {
    return (
      <div className="space-y-2" aria-busy="true">
        <Skeleton className="h-4 w-28" />
        <Skeleton className="h-16 w-full" />
      </div>
    );
  }
  // A failed or empty field list stays out of the way.
  if (isError || !data || data.fields.length === 0) return null;
  const editable = canEdit && data.canEdit;
  const editLabel = t("records:fields.edit");

  return (
    <RecordSection
      id={headingId}
      title={title ?? t("records:fields.title")}
      actions={
        editable ? (
          <Button
            size="xs"
            variant="ghost"
            className="gap-1"
            aria-label={editLabel}
            title={editLabel}
            onClick={() => setEditing(true)}
          >
            <Pencil aria-hidden className="size-3" />
            <span className="hidden sm:inline">{editLabel}</span>
          </Button>
        ) : undefined
      }
    >
      <dl className="rounded-md border border-border bg-card px-3 py-1">
        {data.fields.map((field) => (
          <PropertyRow key={field.id} label={field.name}>
            <FieldValue field={field} />
          </PropertyRow>
        ))}
      </dl>
      {editable && (
        <FieldsDialog
          fields={data.fields}
          open={editing}
          onOpenChange={setEditing}
          pending={save.isPending}
          onSave={(values) =>
            save.mutate(values, {
              onSuccess: () => {
                setEditing(false);
                toast.success(t("records:fields.saved"));
              },
              onError: (caught) =>
                toast.error(errorText(caught, t("records:fields.saveFailed"))),
            })
          }
        />
      )}
    </RecordSection>
  );
}

export default RecordFields;

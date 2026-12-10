import {
  Archive,
  ArchiveRestore,
  MoreHorizontal,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ConfirmDelete,
  errorText,
  OptionSelect,
} from "@/components/maintenance/maintenance-common";
import {
  SettingsGroup,
  SettingsGroupMessage,
  SettingsSection,
} from "@/components/settings-layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "@/components/ui/menu";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type {
  RecordFieldDefinition,
  RecordFieldType,
} from "@/fetchers/record-field/record-fields";
import { useRecordFieldDefinitionMutations } from "@/hooks/mutations/record-file/use-record-service-mutations";
import { useRecordFieldDefinitions } from "@/hooks/queries/record-file/use-record-services";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";

// The custom fields of one record type (items first): add, rename, change
// choices, require, archive (hidden on records, values kept) and delete
// (values gone). Needs workspace:manage_settings; the API checks it again.

export const RECORD_FIELD_TYPES = [
  "text",
  "number",
  "date",
  "dropdown",
  "multi_select",
  "boolean",
  "url",
] as const satisfies readonly RecordFieldType[];

const hasOptions = (type: RecordFieldType) =>
  type === "dropdown" || type === "multi_select";

/** One choice per line, trimmed, blanks and repeats dropped. */
export function parseOptions(text: string): string[] {
  const seen = new Set<string>();
  const options: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const option = line.trim();
    if (!option || seen.has(option.toLowerCase())) continue;
    seen.add(option.toLowerCase());
    options.push(option);
  }
  return options;
}

export function useRecordFieldTypeLabel() {
  const { t } = useTranslation();
  const labels: Record<RecordFieldType, string> = {
    text: t("records:fieldSettings.types.text"),
    number: t("records:fieldSettings.types.number"),
    date: t("records:fieldSettings.types.date"),
    dropdown: t("records:fieldSettings.types.dropdown"),
    multi_select: t("records:fieldSettings.types.multiSelect"),
    boolean: t("records:fieldSettings.types.boolean"),
    url: t("records:fieldSettings.types.url"),
  };
  return (type: RecordFieldType) => labels[type] ?? type;
}

type Draft = {
  name: string;
  type: RecordFieldType;
  options: string;
  required: boolean;
};

function FieldDialog({
  field,
  open,
  onOpenChange,
  onSubmit,
  pending,
}: {
  /** null adds a field. */
  field: RecordFieldDefinition | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (draft: Draft) => void;
  pending: boolean;
}) {
  const { t } = useTranslation();
  const typeLabel = useRecordFieldTypeLabel();
  const ids = {
    name: useId(),
    type: useId(),
    options: useId(),
    required: useId(),
  };
  const empty: Draft = { name: "", type: "text", options: "", required: false };
  const [draft, setDraft] = useState<Draft>(empty);

  useEffect(() => {
    if (!open) return;
    setDraft(
      field
        ? {
            name: field.name,
            type: field.type,
            options: field.options.join("\n"),
            required: field.required,
          }
        : { name: "", type: "text", options: "", required: false },
    );
  }, [open, field]);

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));
  const needsOptions = hasOptions(draft.type);
  const valid =
    draft.name.trim().length > 0 &&
    (!needsOptions || parseOptions(draft.options).length > 0);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            if (valid) onSubmit(draft);
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {field
                ? t("records:fieldSettings.editTitle")
                : t("records:fieldSettings.addTitle")}
            </DialogTitle>
            <DialogDescription>
              {t("records:fieldSettings.dialogDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor={ids.name}>
                {t("records:fieldSettings.name")}
              </Label>
              <Input
                id={ids.name}
                value={draft.name}
                maxLength={80}
                required
                autoFocus
                onChange={(event) => set("name", event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={ids.type}>
                {t("records:fieldSettings.type")}
              </Label>
              <OptionSelect
                id={ids.type}
                value={draft.type}
                // The stored values follow the type, so it is fixed once made.
                disabled={Boolean(field)}
                onChange={(value) =>
                  set("type", (value ?? "text") as RecordFieldType)
                }
                options={RECORD_FIELD_TYPES.map((type) => ({
                  value: type,
                  label: typeLabel(type),
                }))}
              />
            </div>
            {needsOptions && (
              <div className="space-y-1.5">
                <Label htmlFor={ids.options}>
                  {t("records:fieldSettings.options")}
                </Label>
                <Textarea
                  id={ids.options}
                  value={draft.options}
                  rows={4}
                  placeholder={t("records:fieldSettings.optionsPlaceholder")}
                  onChange={(event) => set("options", event.target.value)}
                />
                <p className="text-muted-foreground text-xs">
                  {t("records:fieldSettings.optionsHint")}
                </p>
              </div>
            )}
            <div className="flex items-center justify-between gap-3">
              <Label htmlFor={ids.required}>
                {t("records:fieldSettings.required")}
              </Label>
              <Switch
                id={ids.required}
                checked={draft.required}
                onCheckedChange={(checked) => set("required", Boolean(checked))}
              />
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => onOpenChange(false)}
            >
              {t("common:actions.cancel")}
            </Button>
            <Button type="submit" loading={pending} disabled={!valid}>
              {field
                ? t("records:actions.save")
                : t("records:fieldSettings.add")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function RecordFieldSettings({
  workspaceId,
  recordType,
  title,
  description,
}: {
  workspaceId: string;
  recordType: string;
  title?: string;
  description?: string;
}) {
  const { t } = useTranslation();
  const typeLabel = useRecordFieldTypeLabel();
  const { canManageWebhooks } = useWorkspacePermission();
  // workspace:manage_settings, the same right workspace webhooks take.
  const canManage = canManageWebhooks();
  const { data, isLoading, isError, refetch } = useRecordFieldDefinitions(
    workspaceId,
    recordType,
  );
  const { create, update, remove } = useRecordFieldDefinitionMutations(
    workspaceId,
    recordType,
  );
  const [dialog, setDialog] = useState<{
    field: RecordFieldDefinition | null;
  } | null>(null);
  const [deleting, setDeleting] = useState<RecordFieldDefinition | null>(null);
  const fields = data?.fields ?? [];
  const failed = (fallback: string) => (caught: unknown) =>
    toast.error(errorText(caught, fallback));

  const submit = (draft: Draft) => {
    const options = hasOptions(draft.type)
      ? parseOptions(draft.options)
      : undefined;
    const field = dialog?.field;
    const done = {
      onSuccess: () => {
        setDialog(null);
        toast.success(t("records:fieldSettings.saved"));
      },
      onError: failed(t("records:fieldSettings.saveFailed")),
    };
    if (field) {
      update.mutate(
        {
          fieldId: field.id,
          patch: { name: draft.name.trim(), required: draft.required, options },
        },
        done,
      );
    } else {
      create.mutate(
        {
          name: draft.name.trim(),
          type: draft.type,
          required: draft.required,
          options,
        },
        done,
      );
    }
  };

  const addLabel = t("records:fieldSettings.add");
  return (
    <SettingsSection
      title={title ?? t("records:fieldSettings.title")}
      description={description ?? t("records:fieldSettings.description")}
      actions={
        canManage ? (
          <Button
            size="xs"
            variant="outline"
            className="gap-1"
            aria-label={addLabel}
            title={addLabel}
            onClick={() => setDialog({ field: null })}
          >
            <Plus aria-hidden className="size-3" />
            <span className="hidden sm:inline">{addLabel}</span>
          </Button>
        ) : undefined
      }
    >
      <SettingsGroup>
        {isLoading ? (
          <div className="space-y-2 px-4 py-3" aria-busy="true">
            <Skeleton className="h-4 w-1/2" />
            <Skeleton className="h-4 w-1/3" />
          </div>
        ) : isError ? (
          <SettingsGroupMessage tone="error">
            {t("records:fieldSettings.loadFailed")}{" "}
            <Button variant="link" size="xs" onClick={() => void refetch()}>
              {t("records:actions.retry")}
            </Button>
          </SettingsGroupMessage>
        ) : fields.length === 0 ? (
          <SettingsGroupMessage>
            {t("records:fieldSettings.empty")}
          </SettingsGroupMessage>
        ) : (
          fields.map((field) => {
            const actionsLabel = t("records:fieldSettings.actions", {
              name: field.name,
            });
            return (
              <div
                key={field.id}
                className="flex min-w-0 items-center gap-2 px-4 py-2.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <span
                      className={
                        field.active
                          ? "truncate font-medium text-sm"
                          : "truncate font-medium text-muted-foreground text-sm"
                      }
                    >
                      {field.name}
                    </span>
                    {field.required && (
                      <Badge variant="outline" size="sm">
                        {t("records:fieldSettings.requiredBadge")}
                      </Badge>
                    )}
                    {!field.active && (
                      <Badge variant="secondary" size="sm">
                        {t("records:fieldSettings.archived")}
                      </Badge>
                    )}
                  </div>
                  <p className="truncate text-muted-foreground text-xs">
                    {typeLabel(field.type)}
                    {field.options.length > 0 &&
                      ` · ${field.options.join(", ")}`}
                  </p>
                </div>
                {canManage && (
                  <Menu>
                    <MenuTrigger
                      render={
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={actionsLabel}
                          title={actionsLabel}
                        />
                      }
                    >
                      <MoreHorizontal aria-hidden />
                    </MenuTrigger>
                    <MenuPopup align="end">
                      <MenuItem onClick={() => setDialog({ field })}>
                        <Pencil aria-hidden />
                        {t("records:fieldSettings.edit")}
                      </MenuItem>
                      <MenuItem
                        onClick={() =>
                          update.mutate(
                            {
                              fieldId: field.id,
                              patch: { active: !field.active },
                            },
                            {
                              onError: failed(
                                t("records:fieldSettings.saveFailed"),
                              ),
                            },
                          )
                        }
                      >
                        {field.active ? (
                          <Archive aria-hidden />
                        ) : (
                          <ArchiveRestore aria-hidden />
                        )}
                        {field.active
                          ? t("records:fieldSettings.archive")
                          : t("records:fieldSettings.restore")}
                      </MenuItem>
                      <MenuSeparator />
                      <MenuItem
                        variant="destructive"
                        onClick={() => setDeleting(field)}
                      >
                        <Trash2 aria-hidden />
                        {t("records:fieldSettings.delete")}
                      </MenuItem>
                    </MenuPopup>
                  </Menu>
                )}
              </div>
            );
          })
        )}
      </SettingsGroup>
      <FieldDialog
        field={dialog?.field ?? null}
        open={dialog !== null}
        onOpenChange={(open) => {
          if (!open) setDialog(null);
        }}
        onSubmit={submit}
        pending={create.isPending || update.isPending}
      />
      <ConfirmDelete
        name={deleting?.name ?? ""}
        description={t("records:fieldSettings.deleteDescription")}
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        pending={remove.isPending}
        onConfirm={() => {
          if (!deleting) return;
          remove.mutate(deleting.id, {
            onSuccess: () => setDeleting(null),
            onError: failed(t("records:fieldSettings.saveFailed")),
          });
        }}
      />
    </SettingsSection>
  );
}

export default RecordFieldSettings;

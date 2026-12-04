import { Lock, Pencil, Plus, Printer, QrCode, Trash2 } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { LabelSheetDialog } from "@/components/qr/label-sheet-dialog";
import { QrCodeDialog } from "@/components/qr/qr-code-dialog";
import {
  SettingsGroup,
  SettingsGroupMessage,
  SettingsSection,
} from "@/components/settings-layout";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import type {
  IntakeFormPreset,
  IntakeFormSettings,
} from "@/fetchers/intake-sources/intake-sources";
import { useIntakeFormPresetMutations } from "@/hooks/mutations/intake-sources/use-intake-source-mutations";
import useGetCustomFieldsByProject from "@/hooks/queries/custom-field/use-get-custom-fields-by-project";
import { useIntakeFormPresets } from "@/hooks/queries/intake-sources/use-intake-sources";
import {
  type PresetField,
  presetFieldsOf,
  presetLabels,
} from "@/lib/intake-form-presets";
import type { QrTarget } from "@/lib/qr/targets";
import { toast } from "@/lib/toast";

function errorText(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

/**
 * Prefilled links of the request form, each a QR label: a name (the label's
 * title line), values for some of the form's fields, and which are locked.
 */
export default function RequestFormPresets({
  projectId,
  settings,
}: {
  projectId: string;
  settings: IntakeFormSettings;
}) {
  const { t } = useTranslation();
  const saved = Boolean(settings.path);
  const {
    data: presets,
    isLoading,
    isError,
  } = useIntakeFormPresets(projectId, saved);
  const { data: customFields } = useGetCustomFieldsByProject(projectId);
  const { remove } = useIntakeFormPresetMutations(projectId);
  const fields = presetFieldsOf(customFields ?? [], settings.customFieldIds);
  const [editing, setEditing] = useState<IntakeFormPreset | "new" | null>(null);
  const [qrTarget, setQrTarget] = useState<QrTarget | null>(null);
  const [printOpen, setPrintOpen] = useState(false);
  const labels = settings.path
    ? presetLabels(
        settings.path,
        t("settings:projectIntake.form.presets.plainForm"),
        presets ?? [],
      )
    : [];

  return (
    <SettingsSection
      title={t("settings:projectIntake.form.presets.title")}
      description={t("settings:projectIntake.form.presets.description")}
    >
      {!saved ? (
        <SettingsGroup>
          <SettingsGroupMessage>
            {t("settings:projectIntake.form.presets.needsSave")}
          </SettingsGroupMessage>
        </SettingsGroup>
      ) : isLoading ? (
        <Skeleton className="h-24 w-full" />
      ) : isError ? (
        <SettingsGroup>
          <SettingsGroupMessage tone="error">
            {t("settings:projectIntake.form.presets.loadError")}
          </SettingsGroupMessage>
        </SettingsGroup>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => setEditing("new")}>
              <Plus className="size-4" />
              {t("settings:projectIntake.form.presets.add")}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setPrintOpen(true)}
            >
              <Printer className="size-4" />
              {t("settings:projectIntake.form.presets.printLabels")}
            </Button>
          </div>
          <SettingsGroup>
            {(presets ?? []).length === 0 ? (
              <SettingsGroupMessage>
                {t("settings:projectIntake.form.presets.empty")}
              </SettingsGroupMessage>
            ) : (
              <ul className="divide-y">
                {(presets ?? []).map((preset) => {
                  const filled = Object.keys(preset.values).length;
                  const locked = preset.lockedFieldIds.length;
                  return (
                    <li
                      key={preset.id}
                      className="flex items-center gap-3 px-4 py-2.5"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium text-sm">
                          {preset.name}
                        </p>
                        <p className="flex items-center gap-1 text-muted-foreground text-xs">
                          {filled === 0
                            ? t("settings:projectIntake.form.presets.noValues")
                            : t(
                                "settings:projectIntake.form.presets.valuesCount",
                                { count: filled },
                              )}
                          {locked > 0 && (
                            <>
                              <span aria-hidden="true"> · </span>
                              <Lock className="size-3" aria-hidden="true" />
                              {t(
                                "settings:projectIntake.form.presets.lockedCount",
                                { count: locked },
                              )}
                            </>
                          )}
                        </p>
                      </div>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={t(
                          "settings:projectIntake.form.presets.qr",
                          {
                            name: preset.name,
                          },
                        )}
                        title={t("settings:projectIntake.form.presets.qr", {
                          name: preset.name,
                        })}
                        onClick={() =>
                          setQrTarget({
                            kind: "intake-form",
                            path: preset.path,
                            title: preset.name,
                          })
                        }
                      >
                        <QrCode className="size-4" />
                      </Button>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={t(
                          "settings:projectIntake.form.presets.edit",
                          { name: preset.name },
                        )}
                        title={t("settings:projectIntake.form.presets.edit", {
                          name: preset.name,
                        })}
                        onClick={() => setEditing(preset)}
                      >
                        <Pencil className="size-4" />
                      </Button>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={t(
                          "settings:projectIntake.form.presets.delete",
                          { name: preset.name },
                        )}
                        title={t("settings:projectIntake.form.presets.delete", {
                          name: preset.name,
                        })}
                        disabled={remove.isPending}
                        onClick={() =>
                          remove.mutate(preset.id, {
                            onSuccess: () =>
                              toast.success(
                                t(
                                  "settings:projectIntake.form.presets.deleted",
                                ),
                              ),
                            onError: (error) =>
                              toast.error(
                                errorText(
                                  error,
                                  t("settings:projectIntake.saveError"),
                                ),
                              ),
                          })
                        }
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    </li>
                  );
                })}
              </ul>
            )}
          </SettingsGroup>
        </div>
      )}
      {editing && (
        <PresetDialog
          projectId={projectId}
          fields={fields}
          preset={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}
      <QrCodeDialog
        target={qrTarget}
        open={qrTarget !== null}
        onOpenChange={(open) => !open && setQrTarget(null)}
      />
      <LabelSheetDialog
        labels={labels}
        open={printOpen}
        onOpenChange={setPrintOpen}
        initialSelectedIds={
          (presets ?? []).length > 0
            ? (presets ?? []).map((preset) => preset.id)
            : undefined
        }
      />
    </SettingsSection>
  );
}

function PresetDialog({
  projectId,
  fields,
  preset,
  onClose,
}: {
  projectId: string;
  fields: PresetField[];
  preset: IntakeFormPreset | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const nameId = useId();
  const { create, update } = useIntakeFormPresetMutations(projectId);
  const [name, setName] = useState(preset?.name ?? "");
  const [values, setValues] = useState<Record<string, string>>(() => ({
    ...(preset?.values ?? {}),
  }));
  const [locked, setLocked] = useState<Set<string>>(
    () => new Set(preset?.lockedFieldIds ?? []),
  );
  const pending = create.isPending || update.isPending;

  const setValue = (id: string, value: string) => {
    setValues((current) => ({ ...current, [id]: value }));
    if (!value.trim()) {
      setLocked((current) => {
        const next = new Set(current);
        next.delete(id);
        return next;
      });
    }
  };

  const onSave = () => {
    const cleaned = Object.fromEntries(
      Object.entries(values).filter(([, value]) => value.trim() !== ""),
    );
    const body = {
      name: name.trim(),
      values: cleaned,
      lockedFieldIds: [...locked].filter((id) => id in cleaned),
    };
    const done = {
      onSuccess: () => {
        toast.success(t("settings:projectIntake.form.presets.saved"));
        onClose();
      },
      onError: (error: unknown) =>
        toast.error(errorText(error, t("settings:projectIntake.saveError"))),
    };
    if (preset) update.mutate({ id: preset.id, ...body }, done);
    else create.mutate(body, done);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {preset
              ? t("settings:projectIntake.form.presets.editTitle")
              : t("settings:projectIntake.form.presets.newTitle")}
          </DialogTitle>
          <DialogDescription>
            {t("settings:projectIntake.form.presets.fieldsHint")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor={nameId}>
              {t("settings:projectIntake.form.presets.name")}
            </Label>
            <Input
              id={nameId}
              value={name}
              maxLength={120}
              aria-describedby={`${nameId}-hint`}
              onChange={(event) => setName(event.target.value)}
            />
            <p id={`${nameId}-hint`} className="text-muted-foreground text-xs">
              {t("settings:projectIntake.form.presets.nameHint")}
            </p>
          </div>
          <fieldset className="space-y-3">
            <legend className="font-medium text-sm">
              {t("settings:projectIntake.form.presets.fields")}
            </legend>
            <p className="text-muted-foreground text-xs">
              {t("settings:projectIntake.form.presets.lockHint")}
            </p>
            {fields.length === 0 ? (
              <p className="text-muted-foreground text-xs">
                {t("settings:projectIntake.form.presets.noFields")}
              </p>
            ) : (
              fields.map((field) => (
                <PresetFieldRow
                  key={field.id}
                  field={field}
                  value={values[field.id] ?? ""}
                  locked={locked.has(field.id)}
                  onValue={(value) => setValue(field.id, value)}
                  onLocked={(next) =>
                    setLocked((current) => {
                      const copy = new Set(current);
                      if (next) copy.add(field.id);
                      else copy.delete(field.id);
                      return copy;
                    })
                  }
                />
              ))
            )}
          </fieldset>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" disabled={pending} onClick={onClose}>
            {t("common:actions.cancel")}
          </Button>
          <Button
            loading={pending}
            disabled={name.trim() === ""}
            onClick={onSave}
          >
            {t("settings:projectIntake.form.presets.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PresetFieldRow({
  field,
  value,
  locked,
  onValue,
  onLocked,
}: {
  field: PresetField;
  value: string;
  locked: boolean;
  onValue: (value: string) => void;
  onLocked: (locked: boolean) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const lockId = useId();

  let input: ReactNode;
  if (field.type === "dropdown" || field.type === "boolean") {
    const options =
      field.type === "boolean" ? ["true", "false"] : (field.options ?? []);
    input = (
      <Select
        value={value || null}
        onValueChange={(next) => onValue(String(next ?? ""))}
      >
        <SelectTrigger id={id} className="w-full">
          <SelectValue>{value || t("intake:publicForm.choose")}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="">{t("intake:publicForm.choose")}</SelectItem>
          {options.map((option) => (
            <SelectItem key={option} value={option}>
              {option}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  } else {
    input = (
      <Input
        id={id}
        type={
          field.type === "number"
            ? "number"
            : field.type === "date"
              ? "date"
              : "text"
        }
        maxLength={field.type === "text" ? 1_000 : undefined}
        value={value}
        onChange={(event) => onValue(event.target.value)}
      />
    );
  }

  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{field.name}</Label>
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">{input}</div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Checkbox
            id={lockId}
            checked={locked}
            disabled={value.trim() === ""}
            onCheckedChange={(checked) => onLocked(checked === true)}
          />
          <Label htmlFor={lockId} className="text-xs">
            {t("settings:projectIntake.form.presets.lock")}
          </Label>
        </div>
      </div>
    </div>
  );
}

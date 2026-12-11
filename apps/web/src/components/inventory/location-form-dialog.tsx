import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  errorText,
  OptionSelect,
} from "@/components/maintenance/maintenance-common";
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
import { Textarea } from "@/components/ui/textarea";
import type { LocationDetail } from "@/fetchers/inventory/stock";
import {
  useCreateLocation,
  useUpdateLocation,
} from "@/hooks/mutations/inventory/use-stock-mutations";
import { useWorkCenters } from "@/hooks/queries/maintenance/use-maintenance";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import { FormField, useFormSite } from "./document-fields";
import { BinPicker, SitePicker } from "./pickers";

type Form = {
  siteId: string | null;
  code: string;
  name: string;
  parentId: string | null;
  nettable: boolean;
  storageTypes: string;
  workCenterId: string | null;
  notes: string;
};

const splitTypes = (text: string) => [
  ...new Set(
    text
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean),
  ),
];

/** Creates a stock location, or edits one. */
export function LocationFormDialog({
  workspaceId,
  location,
  defaults,
  open,
  onOpenChange,
  onSaved,
}: {
  workspaceId: string;
  location?: LocationDetail;
  defaults?: { siteId?: string | null; parentId?: string | null };
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved?: (location: LocationDetail) => void;
}) {
  const { t } = useTranslation();
  const base = useId();
  const id = (name: string) => `${base}-${name}`;
  const { canReadWorkCenters } = useWorkspacePermission();
  const create = useCreateLocation(workspaceId);
  const update = useUpdateLocation(workspaceId);
  const pending = create.isPending || update.isPending;

  const initial = (): Form => ({
    siteId: location?.site.id ?? defaults?.siteId ?? null,
    code: location?.code ?? "",
    name: location?.name ?? "",
    parentId: location?.parentId ?? defaults?.parentId ?? null,
    nettable: location?.nettable ?? true,
    storageTypes: location?.storageTypes.join(", ") ?? "",
    workCenterId: location?.workCenter?.id ?? null,
    notes: location?.notes ?? "",
  });
  const [form, setForm] = useState<Form>(initial);
  const [error, setError] = useState<string | null>(null);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setForm(initial());
      setError(null);
    }
  }
  const set = (patch: Partial<Form>) => {
    setError(null);
    setForm((current) => ({ ...current, ...patch }));
  };
  const { siteId } = useFormSite(workspaceId, form.siteId);
  const centers = useWorkCenters(workspaceId, {}, open && canReadWorkCenters());
  const centerOptions = (centers.data?.items ?? [])
    .filter((center) => center.active || center.id === form.workCenterId)
    .map((center) => ({ value: center.id, label: center.name }));
  // A linked work center this person can't list still shows by name.
  if (
    location?.workCenter &&
    !centerOptions.some((option) => option.value === location.workCenter?.id)
  ) {
    centerOptions.push({
      value: location.workCenter.id,
      label: location.workCenter.name,
    });
  }

  const save = async () => {
    if (!siteId) {
      setError(t("inventory:locations.form.siteMissing"));
      return;
    }
    if (!form.code.trim() || !form.name.trim()) {
      setError(t("inventory:locations.form.namesMissing"));
      return;
    }
    setError(null);
    const values = {
      siteId,
      code: form.code.trim(),
      name: form.name.trim(),
      parentId: form.parentId,
      nettable: form.nettable,
      storageTypes: splitTypes(form.storageTypes),
      workCenterId: form.workCenterId,
      notes: form.notes.trim() || null,
    };
    try {
      const saved = location
        ? await update.mutateAsync({
            binId: location.id,
            patch: {
              ...values,
              // Moved into a place kept out of available stock, it follows
              // that place unless someone asked for something else.
              nettable:
                values.nettable === location.nettable
                  ? undefined
                  : values.nettable,
            },
          })
        : await create.mutateAsync(values);
      toast.success(
        location
          ? t("inventory:locations.form.saved")
          : t("inventory:locations.form.created", { code: saved.code }),
      );
      onOpenChange(false);
      onSaved?.(saved);
    } catch (caught) {
      setError(errorText(caught, t("inventory:locations.form.failed")));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {location
                ? t("inventory:locations.form.editTitle")
                : t("inventory:locations.form.title")}
            </DialogTitle>
            <DialogDescription>
              {t("inventory:locations.form.description")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField
                id={id("code")}
                label={t("inventory:locations.form.code")}
                hint={t("inventory:locations.form.codeHint")}
              >
                <Input
                  id={id("code")}
                  value={form.code}
                  maxLength={60}
                  onChange={(event) => set({ code: event.target.value })}
                />
              </FormField>
              <FormField
                id={id("name")}
                label={t("inventory:locations.form.name")}
              >
                <Input
                  id={id("name")}
                  value={form.name}
                  maxLength={200}
                  onChange={(event) => set({ name: event.target.value })}
                />
              </FormField>
              <FormField
                id={id("site")}
                label={t("inventory:locations.form.site")}
              >
                <SitePicker
                  id={id("site")}
                  workspaceId={workspaceId}
                  value={siteId}
                  onChange={(next) => set({ siteId: next, parentId: null })}
                />
              </FormField>
              <FormField
                id={id("parent")}
                label={t("inventory:locations.form.parent")}
              >
                <BinPicker
                  id={id("parent")}
                  workspaceId={workspaceId}
                  siteId={siteId}
                  noneLabel={t("inventory:locations.form.parentNone")}
                  value={form.parentId}
                  onChange={(parentId) => set({ parentId })}
                />
              </FormField>
            </div>
            <div className="flex items-start gap-2">
              <Checkbox
                id={id("nettable")}
                className="mt-0.5"
                disabled={location?.nettableLocked}
                checked={form.nettable}
                onCheckedChange={(checked) =>
                  set({ nettable: checked === true })
                }
              />
              <label htmlFor={id("nettable")} className="min-w-0 text-sm">
                {t("inventory:locations.form.nettable")}
                <span className="block text-muted-foreground text-xs">
                  {t("inventory:locations.form.nettableHint")}
                </span>
              </label>
            </div>
            <FormField
              id={id("types")}
              label={t("inventory:locations.form.storageTypes")}
              hint={t("inventory:locations.form.storageTypesHint")}
            >
              <Input
                id={id("types")}
                value={form.storageTypes}
                placeholder={t("inventory:locations.form.storageTypesExample")}
                onChange={(event) => set({ storageTypes: event.target.value })}
              />
            </FormField>
            {(canReadWorkCenters() || location?.workCenter) && (
              <FormField
                id={id("center")}
                label={t("inventory:locations.form.workCenter")}
                hint={t("inventory:locations.form.workCenterHint")}
              >
                <OptionSelect
                  id={id("center")}
                  value={form.workCenterId}
                  noneLabel={t("inventory:locations.form.workCenterNone")}
                  options={centerOptions}
                  onChange={(workCenterId) => set({ workCenterId })}
                />
              </FormField>
            )}
            <FormField
              id={id("notes")}
              label={t("inventory:locations.form.notes")}
            >
              <Textarea
                id={id("notes")}
                rows={2}
                value={form.notes}
                maxLength={4000}
                onChange={(event) => set({ notes: event.target.value })}
              />
            </FormField>
            {error && (
              <p role="alert" className="text-destructive-foreground text-sm">
                {error}
              </p>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              {t("common:actions.cancel")}
            </Button>
            <Button type="submit" loading={pending}>
              {location
                ? t("inventory:locations.form.save")
                : t("inventory:locations.form.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

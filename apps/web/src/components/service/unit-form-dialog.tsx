import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { AddressSelect } from "@/components/customers/customer-parts";
import { CustomerPicker } from "@/components/customers/customer-picker";
import { useCustomerError } from "@/components/customers/customer-ui";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormField } from "@/components/purchasing/supplier-ui";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { UnitDetail, UpdateUnitInput } from "@/fetchers/service/units";
import {
  useCreateUnit,
  useUnitMutations,
} from "@/hooks/mutations/service/use-unit-mutations";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import { ServiceItemPicker } from "./service-item-picker";

type Draft = {
  customerId: string | null;
  customerSiteId: string | null;
  itemId: string | null;
  name: string;
  serialNumber: string;
  shippedOn: string;
  labourWarrantyEnds: string;
  partsWarrantyEnds: string;
  notes: string;
};

const draftOf = (unit: UnitDetail | null, customerId?: string): Draft => ({
  customerId: unit?.customer.id ?? customerId ?? null,
  customerSiteId: unit?.site?.id ?? null,
  itemId: unit?.item?.id ?? null,
  name: unit?.name ?? "",
  serialNumber: unit?.serialNumber ?? "",
  shippedOn: unit?.shippedOn ?? "",
  labourWarrantyEnds: unit?.labourWarrantyEnds ?? "",
  partsWarrantyEnds: unit?.partsWarrantyEnds ?? "",
  notes: unit?.notes ?? "",
});

/** Only what changed is sent, so two people rarely undo each other. */
export function unitChanges(draft: Draft, before: Draft): UpdateUnitInput {
  const input: UpdateUnitInput = {};
  if (draft.name.trim() !== before.name) input.name = draft.name.trim();
  for (const key of [
    "customerSiteId",
    "itemId",
    "serialNumber",
    "shippedOn",
    "labourWarrantyEnds",
    "partsWarrantyEnds",
    "notes",
  ] as const) {
    const value = draft[key]?.trim() || null;
    if (value !== (before[key] || null)) input[key] = value;
  }
  return input;
}

/** Registers a unit at a customer, or changes one. */
export function UnitFormDialog({
  workspaceId,
  unit,
  customerId,
  open,
  onOpenChange,
  onSaved,
}: {
  workspaceId: string;
  /** Left out: a new unit. */
  unit?: UnitDetail;
  /** The customer a new unit starts with. */
  customerId?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved?: (unit: UnitDetail) => void;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const id = (field: string) => `${baseId}-${field}`;
  const explain = useCustomerError();
  const { canReadItems } = useWorkspacePermission();
  const create = useCreateUnit(workspaceId);
  const { update } = useUnitMutations(workspaceId, unit?.id ?? "");
  const [draft, setDraft] = useState<Draft>(() => draftOf(null));
  const [itemName, setItemName] = useState("");
  const [error, setError] = useState<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: filled when the dialog opens; a refetch must not undo typing
  useEffect(() => {
    if (!open) return;
    setDraft(draftOf(unit ?? null, customerId));
    setItemName("");
    setError(null);
  }, [open]);

  const set = (patch: Partial<Draft>) =>
    setDraft((current) => ({ ...current, ...patch }));
  const named = Boolean(
    draft.name.trim() || (!unit && (draft.itemId || draft.serialNumber.trim())),
  );
  const ready = draft.customerId !== null && named;

  const submit = async () => {
    if (!draft.customerId) return;
    setError(null);
    try {
      const saved = unit
        ? await update.mutateAsync(unitChanges(draft, draftOf(unit)))
        : await create.mutateAsync({
            customerId: draft.customerId,
            // Left out, the API takes the item's name and works the warranty
            // out from the settings.
            ...unitChanges(draft, draftOf(null)),
          });
      toast.success(
        unit
          ? t("service:units.toast.saved")
          : t("service:units.toast.created", { name: saved.name }),
      );
      onOpenChange(false);
      onSaved?.(saved);
    } catch (caught) {
      setError(explain(caught, t("service:units.saveError")));
    }
  };

  const dates = (
    field: "shippedOn" | "labourWarrantyEnds" | "partsWarrantyEnds",
    label: string,
  ) => (
    <FormField id={id(field)} label={label}>
      <Input
        id={id(field)}
        type="date"
        value={draft[field]}
        onChange={(event) => set({ [field]: event.target.value })}
      />
    </FormField>
  );

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={
        unit ? t("service:units.form.editTitle") : t("service:units.form.title")
      }
      description={unit ? undefined : t("service:units.form.description")}
      submitLabel={
        unit ? t("service:units.form.save") : t("service:units.form.submit")
      }
      submitDisabled={!ready}
      pending={create.isPending || update.isPending}
      error={error}
      onSubmit={() => void submit()}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {!unit && (
          <FormField
            id={id("customer")}
            label={t("service:units.fields.customer")}
          >
            <CustomerPicker
              id={id("customer")}
              workspaceId={workspaceId}
              value={draft.customerId}
              allowCreate
              onChange={(next) =>
                set({ customerId: next, customerSiteId: null })
              }
            />
          </FormField>
        )}
        <FormField
          id={id("site")}
          label={t("service:units.fields.address")}
          className={unit && "sm:col-span-2"}
        >
          <AddressSelect
            id={id("site")}
            workspaceId={workspaceId}
            customerId={draft.customerId}
            value={draft.customerSiteId}
            onChange={(customerSiteId) => set({ customerSiteId })}
          />
        </FormField>
        {canReadItems() && (
          <FormField id={id("item")} label={t("service:units.fields.item")}>
            <ServiceItemPicker
              id={id("item")}
              workspaceId={workspaceId}
              value={draft.itemId}
              noneLabel={t("service:units.fields.noItem")}
              onChange={(itemId, item) => {
                set({ itemId });
                setItemName(item?.name ?? "");
              }}
            />
          </FormField>
        )}
        <FormField
          id={id("serial")}
          label={t("service:units.fields.serialNumber")}
        >
          <Input
            id={id("serial")}
            value={draft.serialNumber}
            maxLength={120}
            autoComplete="off"
            onChange={(event) => set({ serialNumber: event.target.value })}
          />
        </FormField>
        <FormField
          id={id("name")}
          label={t("service:units.fields.name")}
          className="sm:col-span-2"
        >
          <Input
            id={id("name")}
            value={draft.name}
            maxLength={200}
            autoComplete="off"
            placeholder={itemName || t("service:units.form.namePlaceholder")}
            onChange={(event) => set({ name: event.target.value })}
          />
        </FormField>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        {dates("shippedOn", t("service:units.fields.shippedOn"))}
        {dates("labourWarrantyEnds", t("service:units.fields.labourWarranty"))}
        {dates("partsWarrantyEnds", t("service:units.fields.partsWarranty"))}
      </div>
      {!unit && (
        <p className="text-muted-foreground text-xs">
          {t("service:units.form.warrantyHint")}
        </p>
      )}
      <FormField id={id("notes")} label={t("service:units.fields.notes")}>
        <Textarea
          id={id("notes")}
          rows={3}
          maxLength={10_000}
          value={draft.notes}
          onChange={(event) => set({ notes: event.target.value })}
        />
      </FormField>
    </FormDialog>
  );
}

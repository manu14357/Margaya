import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { PreflightDialog } from "@/components/app-record/preflight-dialog";
import { QuantityInput } from "@/components/inventory/pickers";
import { OptionSelect } from "@/components/maintenance/maintenance-common";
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
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type { SupplierItem } from "@/fetchers/purchasing/suppliers";
import { useSupplierItemMutations } from "@/hooks/mutations/purchasing/use-supplier-mutations";
import { useUnits } from "@/hooks/queries/unit/use-units";
import { toast } from "@/lib/toast";
import { unitDisplayName } from "@/lib/workspace-apps";
import {
  itemCode,
  type PurchaseItem,
  PurchaseItemPicker,
} from "./purchase-item-picker";
import { SupplierPicker } from "./supplier-picker";
import {
  FormError,
  FormField,
  orNull,
  readDays,
  useGuardedSave,
  usePurchasingError,
  useSupplierProblem,
} from "./supplier-ui";

type Draft = {
  supplierPartNumber: string;
  purchaseUnitId: string | null;
  conversionFactor: string;
  minOrderQuantity: string;
  orderMultiple: string;
  leadTimeDays: string;
  notes: string;
  preferred: boolean;
  active: boolean;
};

function draftOf(link: SupplierItem | undefined): Draft {
  const otherUnit = link && link.purchaseUnit.id !== link.unit.id;
  return {
    supplierPartNumber: link?.supplierPartNumber ?? "",
    purchaseUnitId: otherUnit ? link.purchaseUnit.id : null,
    conversionFactor: otherUnit ? link.conversionFactor : "",
    minOrderQuantity: link?.minOrderQuantity ?? "",
    orderMultiple: link?.orderMultiple ?? "",
    leadTimeDays: link?.leadTimeDays?.toString() ?? "",
    notes: link?.notes ?? "",
    preferred: link?.preferred ?? false,
    active: link?.active ?? true,
  };
}

/**
 * Adds an item to a supplier, or changes how it is bought. From a supplier's
 * page the item is picked, from an item's page the supplier. Prices have
 * their own dialog.
 */
export function SupplierItemDialog({
  workspaceId,
  link,
  supplier,
  item,
  open,
  onOpenChange,
  onAdded,
}: {
  workspaceId: string;
  /** The entry to change; without it one is added. */
  link?: SupplierItem;
  /** Adding from this supplier's page. */
  supplier?: { id: string; name: string };
  /** Adding from this item's page. */
  item?: PurchaseItem;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAdded?: (link: SupplierItem) => void;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const id = (field: string) => `${baseId}-${field}`;
  const units = useUnits(open ? workspaceId : undefined);
  const { add, update } = useSupplierItemMutations(workspaceId);
  const describe = useSupplierProblem();
  const explain = usePurchasingError();
  const [draft, setDraft] = useState<Draft>(() => draftOf(link));
  const [pickedItem, setPickedItem] = useState<PurchaseItem | null>(null);
  const [supplierId, setSupplierId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const guarded = useGuardedSave<SupplierItem>((caught) =>
    setError(explain(caught)),
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: refilled when the dialog opens, not when the list refetches under it
  useEffect(() => {
    if (!open) return;
    setDraft(draftOf(link));
    setPickedItem(null);
    setSupplierId(null);
    setError(null);
  }, [open]);

  const chosenItem = item ?? pickedItem;
  const chosenSupplier = supplier?.id ?? supplierId;
  const unit = link?.unit ?? chosenItem?.unit ?? null;
  const purchaseUnit =
    (units.data?.units ?? []).find(
      (entry) => entry.id === draft.purchaseUnitId,
    ) ?? null;
  const orderUnitCode = purchaseUnit?.code ?? unit?.code ?? null;
  const ready = link ? true : Boolean(chosenItem && chosenSupplier);
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));

  const subtitle = link
    ? `${itemCode(link.item)} ${link.item.name} · ${link.supplier.name}`
    : supplier
      ? t("purchasing:suppliers.items.newDescription", {
          supplier: supplier.name,
        })
      : chosenItem
        ? `${itemCode(chosenItem)} ${chosenItem.name}`
        : "";

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    const leadTimeDays = readDays(draft.leadTimeDays);
    if (leadTimeDays === undefined) {
      setError(t("purchasing:suppliers.form.leadTimeInvalid"));
      return;
    }
    const before = draftOf(link);
    const unitChanged =
      !link ||
      before.purchaseUnitId !== draft.purchaseUnitId ||
      before.conversionFactor !== draft.conversionFactor;
    const input = {
      supplierPartNumber: orNull(draft.supplierPartNumber),
      ...(unitChanged
        ? {
            purchaseUnitId: draft.purchaseUnitId,
            // Empty: the API looks the conversion up.
            ...(draft.purchaseUnitId && draft.conversionFactor
              ? { conversionFactor: draft.conversionFactor }
              : {}),
          }
        : {}),
      minOrderQuantity: draft.minOrderQuantity || null,
      orderMultiple: draft.orderMultiple || null,
      leadTimeDays,
      notes: orNull(draft.notes),
      preferred: draft.preferred,
      active: draft.active,
    };
    await guarded.save(async (acknowledgedWarnings) => {
      const saved = link
        ? await update.mutateAsync({
            supplierId: link.supplier.id,
            supplierItemId: link.id,
            input: { ...input, acknowledgedWarnings },
          })
        : await add.mutateAsync({
            supplierId: chosenSupplier ?? "",
            input: { ...input, itemId: chosenItem?.id ?? "" },
          });
      toast.success(
        link
          ? t("purchasing:suppliers.form.saved")
          : t("purchasing:suppliers.items.added"),
      );
      onOpenChange(false);
      if (!link) onAdded?.(saved);
      return saved;
    });
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-lg">
          <form onSubmit={submit} className="contents">
            <DialogHeader>
              <DialogTitle>
                {link
                  ? t("purchasing:suppliers.items.editTitle")
                  : supplier
                    ? t("purchasing:suppliers.items.newTitle")
                    : t("purchasing:suppliers.items.newSupplierTitle")}
              </DialogTitle>
              <DialogDescription>{subtitle}</DialogDescription>
            </DialogHeader>
            <DialogPanel className="space-y-4">
              {!link && supplier && (
                <FormField
                  id={id("item")}
                  label={t("purchasing:suppliers.items.item")}
                >
                  <PurchaseItemPicker
                    id={id("item")}
                    workspaceId={workspaceId}
                    value={pickedItem}
                    onChange={setPickedItem}
                  />
                </FormField>
              )}
              {!link && item && (
                <FormField
                  id={id("supplier")}
                  label={t("purchasing:suppliers.items.supplier")}
                >
                  <SupplierPicker
                    id={id("supplier")}
                    workspaceId={workspaceId}
                    value={supplierId}
                    onChange={setSupplierId}
                  />
                </FormField>
              )}
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField
                  id={id("part")}
                  label={t("purchasing:suppliers.items.partNumber")}
                >
                  <Input
                    id={id("part")}
                    value={draft.supplierPartNumber}
                    maxLength={200}
                    autoComplete="off"
                    onChange={(event) =>
                      set("supplierPartNumber", event.target.value)
                    }
                  />
                </FormField>
                <FormField
                  id={id("lead")}
                  label={t("purchasing:suppliers.fields.leadTimeDays")}
                >
                  <Input
                    id={id("lead")}
                    inputMode="numeric"
                    maxLength={4}
                    value={draft.leadTimeDays}
                    placeholder={link?.supplierLeadTimeDays?.toString()}
                    onChange={(event) =>
                      set("leadTimeDays", event.target.value)
                    }
                  />
                </FormField>
                <FormField
                  id={id("unit")}
                  label={t("purchasing:suppliers.items.purchaseUnit")}
                >
                  <OptionSelect
                    id={id("unit")}
                    value={draft.purchaseUnitId}
                    noneLabel={
                      unit
                        ? t("purchasing:suppliers.items.ownUnitNamed", {
                            unit: unit.code,
                          })
                        : t("purchasing:suppliers.items.ownUnit")
                    }
                    onChange={(value) => {
                      set("purchaseUnitId", value);
                      set("conversionFactor", "");
                    }}
                    options={(units.data?.units ?? [])
                      .filter(
                        (entry) =>
                          entry.id !== unit?.id &&
                          (entry.active || entry.id === draft.purchaseUnitId),
                      )
                      .map((entry) => ({
                        value: entry.id,
                        label: `${entry.code} · ${unitDisplayName(entry, t)}`,
                      }))}
                  />
                </FormField>
                {draft.purchaseUnitId && (
                  <FormField
                    id={id("factor")}
                    label={t("purchasing:suppliers.items.factor", {
                      unit: purchaseUnit?.code ?? "",
                    })}
                    hint={t("purchasing:suppliers.items.factorHint")}
                  >
                    <QuantityInput
                      id={id("factor")}
                      value={draft.conversionFactor}
                      unitCode={unit?.code}
                      onChange={(value) => set("conversionFactor", value)}
                    />
                  </FormField>
                )}
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField
                  id={id("min")}
                  label={t("purchasing:suppliers.items.minimum")}
                >
                  <QuantityInput
                    id={id("min")}
                    value={draft.minOrderQuantity}
                    unitCode={orderUnitCode}
                    onChange={(value) => set("minOrderQuantity", value)}
                  />
                </FormField>
                <FormField
                  id={id("multiple")}
                  label={t("purchasing:suppliers.items.multiple")}
                >
                  <QuantityInput
                    id={id("multiple")}
                    value={draft.orderMultiple}
                    unitCode={orderUnitCode}
                    onChange={(value) => set("orderMultiple", value)}
                  />
                </FormField>
              </div>
              <FormField
                id={id("notes")}
                label={t("purchasing:suppliers.fields.notes")}
              >
                <Textarea
                  id={id("notes")}
                  rows={2}
                  maxLength={5_000}
                  value={draft.notes}
                  onChange={(event) => set("notes", event.target.value)}
                />
              </FormField>
              <div className="flex flex-col gap-2">
                <label
                  htmlFor={id("preferred")}
                  className="flex min-h-8 items-center gap-2 text-sm pointer-coarse:min-h-11"
                >
                  <Switch
                    id={id("preferred")}
                    checked={draft.preferred}
                    onCheckedChange={(checked) => set("preferred", checked)}
                  />
                  {t("purchasing:suppliers.items.makePreferred")}
                </label>
                {link && (
                  <label
                    htmlFor={id("active")}
                    className="flex min-h-8 items-center gap-2 text-sm pointer-coarse:min-h-11"
                  >
                    <Switch
                      id={id("active")}
                      checked={draft.active}
                      onCheckedChange={(checked) => set("active", checked)}
                    />
                    {t("purchasing:suppliers.items.stillSold")}
                  </label>
                )}
              </div>
              <FormError>{error}</FormError>
            </DialogPanel>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
              >
                {t("common:actions.cancel")}
              </Button>
              <Button
                type="submit"
                disabled={!ready}
                loading={add.isPending || update.isPending}
              >
                {link
                  ? t("purchasing:suppliers.form.save")
                  : t("purchasing:suppliers.items.addAction")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <PreflightDialog {...guarded.dialogProps} describe={describe} />
    </>
  );
}

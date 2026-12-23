import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { inventoryErrorText } from "@/components/inventory/count-errors";
import {
  BinPicker,
  QuantityInput,
  stockItemCode,
} from "@/components/inventory/pickers";
import { isQuantity } from "@/components/inventory/quantity";
import { ItemPicker } from "@/components/item-method/item-picker";
import { OptionSelect } from "@/components/maintenance/maintenance-common";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { trimZeros } from "@/components/purchasing/quote-ui";
import { FormField, orNull } from "@/components/purchasing/supplier-ui";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import type { OrderMaterial } from "@/fetchers/production/materials";
import { useMaterialMutations } from "@/hooks/mutations/production/use-material-mutations";
import type { MaterialOrder } from "./material-ui";

const COMPONENT_KINDS = ["part", "material", "consumable"];
type Picked = React.ComponentProps<typeof ItemPicker>["value"];

/** 0 up to 99.999 percent. */
const isLoss = (value: string) => /^\d{1,2}(\.\d{1,3})?$/.test(value);

/**
 * One material of one order: added by hand, or changed for this order only.
 * The item's own make method stays as it is.
 */
export function MaterialFormDialog({
  workspaceId,
  order,
  inventory,
  material,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  order: MaterialOrder;
  inventory: boolean;
  /** The material to change; null adds one. */
  material: OrderMaterial | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const base = useId();
  const { add, update } = useMaterialMutations(workspaceId, order.id);
  const [item, setItem] = useState<Picked>(null);
  const [quantityPer, setQuantityPer] = useState("");
  const [loss, setLoss] = useState("");
  const [operationId, setOperationId] = useState<string | null>(null);
  const [binId, setBinId] = useState<string | null>(null);
  const [automatic, setAutomatic] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: filled when the dialog opens only
  useEffect(() => {
    if (!open) return;
    setItem(null);
    setQuantityPer(material ? trimZeros(material.quantityPer) : "1");
    const percent = material ? trimZeros(material.scrapPercent) : "";
    setLoss(percent === "0" ? "" : percent);
    setOperationId(material?.operation?.id ?? null);
    setBinId(material?.bin?.id ?? null);
    setAutomatic(material?.consume === "backflush");
    setNote(material?.note ?? "");
    setError(null);
  }, [open]);

  const unit = material?.item.unit ?? item?.unit.code;
  const ready =
    (material || item) &&
    isQuantity(quantityPer) &&
    (loss === "" || isLoss(loss));
  const pending = add.isPending || update.isPending;

  const submit = async () => {
    if (!ready || pending) return;
    setError(null);
    const fields = {
      quantityPer,
      scrapPercent: loss || "0",
      operationId,
      binId,
      consume: automatic ? ("backflush" as const) : ("manual" as const),
      note: orNull(note),
    };
    try {
      if (material) {
        await update.mutateAsync({ materialId: material.id, ...fields });
      } else if (item) {
        await add.mutateAsync({ itemId: item.id, ...fields });
      }
      onOpenChange(false);
    } catch (caught) {
      setError(inventoryErrorText(caught, t("production:materials.failed")));
    }
  };

  return (
    <FormDialog
      className="sm:max-w-lg"
      open={open}
      onOpenChange={onOpenChange}
      title={
        material
          ? t("production:materials.form.editTitle")
          : t("production:materials.form.addTitle")
      }
      description={t("production:materials.form.description")}
      submitLabel={
        material
          ? t("production:materials.form.save")
          : t("production:materials.form.add")
      }
      submitDisabled={!ready}
      pending={pending}
      error={error}
      onSubmit={() => void submit()}
    >
      {material ? (
        <p className="break-words text-sm">
          <span className="font-medium">{material.item.name}</span>{" "}
          <span className="font-mono text-muted-foreground text-xs">
            {stockItemCode(material.item)}
          </span>
        </p>
      ) : (
        <ItemPicker
          workspaceId={workspaceId}
          kinds={COMPONENT_KINDS}
          excludeIds={[order.item.id]}
          value={item}
          onChange={setItem}
          label={t("production:materials.form.item")}
        />
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          id={`${base}-quantity`}
          label={t("production:materials.form.quantityPer")}
        >
          <QuantityInput
            id={`${base}-quantity`}
            value={quantityPer}
            unitCode={unit}
            onChange={setQuantityPer}
          />
        </FormField>
        <FormField
          id={`${base}-loss`}
          label={t("production:materials.form.loss")}
          hint={t("production:materials.form.lossHint")}
        >
          <QuantityInput
            id={`${base}-loss`}
            value={loss}
            unitCode="%"
            decimals={3}
            placeholder="0"
            invalid={loss !== "" && !isLoss(loss)}
            onChange={setLoss}
          />
        </FormField>
        {order.operations.length > 0 && (
          <FormField
            id={`${base}-operation`}
            label={t("production:materials.form.operation")}
          >
            <OptionSelect
              id={`${base}-operation`}
              label={t("production:materials.form.operation")}
              value={operationId}
              noneLabel={t("production:materials.form.noOperation")}
              options={order.operations.map(({ id, name }) => ({
                value: id,
                label: name,
              }))}
              onChange={setOperationId}
            />
          </FormField>
        )}
        {inventory && (
          <FormField
            id={`${base}-bin`}
            label={t("production:materials.form.bin")}
          >
            <BinPicker
              id={`${base}-bin`}
              workspaceId={workspaceId}
              siteId={order.site?.id ?? null}
              itemId={material?.item.id ?? item?.id}
              unitCode={unit}
              noneLabel={t("production:materials.move.anyBin")}
              value={binId}
              onChange={setBinId}
            />
          </FormField>
        )}
      </div>
      <div className="flex items-start justify-between gap-3">
        <span className="min-w-0">
          <label
            htmlFor={`${base}-automatic`}
            className="block font-medium text-sm"
          >
            {t("production:materials.form.automatic")}
          </label>
          <span className="text-muted-foreground text-xs">
            {t("production:materials.form.automaticHint")}
          </span>
        </span>
        <Switch
          id={`${base}-automatic`}
          checked={automatic}
          onCheckedChange={setAutomatic}
        />
      </div>
      <FormField
        id={`${base}-note`}
        label={t("production:materials.form.note")}
      >
        <Input
          id={`${base}-note`}
          value={note}
          maxLength={500}
          onChange={(event) => setNote(event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

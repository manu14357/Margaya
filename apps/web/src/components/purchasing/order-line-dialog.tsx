import { useDeferredValue, useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useEditConflict } from "@/components/app-record/edit-conflict";
import { TaxCodeField } from "@/components/finance/tax-code-field";
import { QuantityInput } from "@/components/inventory/pickers";
import { isQuantity } from "@/components/inventory/quantity";
import { OptionSelect } from "@/components/maintenance/maintenance-common";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type {
  Order,
  OrderLine,
  OrderLineInput,
} from "@/fetchers/purchasing/orders";
import { getOrder } from "@/fetchers/purchasing/orders";
import type { OrderMutations } from "@/hooks/mutations/purchasing/use-order-mutations";
import { useLineDefaults } from "@/hooks/queries/purchasing/use-orders";
import { useUnits } from "@/hooks/queries/unit/use-units";
import { toast } from "@/lib/toast";
import { typedDecimal } from "@/lib/typed-decimal";
import { useOrderError } from "./order-ui";
import { formatAmount, PriceInput } from "./price";
import { type PurchaseItem, PurchaseItemPicker } from "./purchase-item-picker";
import { FormDialog } from "./quote-forms";
import { trimZeros } from "./quote-ui";
import { FormField, orNull } from "./supplier-ui";

type Draft = {
  kind: "item" | "other";
  item: PurchaseItem | null;
  description: string;
  quantity: string;
  unitId: string | null;
  factor: string;
  /** Null until typed: the supplier's price then counts. */
  unitPrice: string | null;
  setupPrice: string;
  partNumber: string;
  requiredDate: string;
  note: string;
  taxCodeId: string | null;
};

function draftOf(line: OrderLine | null): Draft {
  return {
    kind: line && !line.item ? "other" : "item",
    item: line?.item
      ? {
          id: line.item.id,
          number: line.item.number,
          revision: "",
          name: line.item.name,
          unit: {
            id: "",
            code: line.item.unitCode,
          } as PurchaseItem["unit"],
        }
      : null,
    description: line?.description ?? "",
    quantity: trimZeros(line?.quantity ?? "1"),
    unitId: line?.unitId ?? null,
    factor: trimZeros(line?.conversionFactor ?? ""),
    unitPrice: line?.unitPrice ? trimZeros(line.unitPrice) : null,
    setupPrice: trimZeros(line?.setupPrice ?? "") || "0",
    partNumber: line?.supplierPartNumber ?? "",
    requiredDate: line?.requiredDate ?? "",
    note: line?.note ?? "",
    taxCodeId: line?.taxCodeId ?? null,
  };
}

/**
 * Adds a line, or changes one. An item brings the supplier's unit, part
 * number and price for the quantity; all of it can be typed over.
 */
export function OrderLineDialog({
  workspaceId,
  order,
  line,
  mutations,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  order: Order;
  /** Null: a new line. */
  line: OrderLine | null;
  mutations: Pick<OrderMutations, "addLines" | "updateLine">;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t, i18n } = useTranslation();
  const baseId = useId();
  const id = (field: string) => `${baseId}-${field}`;
  const explain = useOrderError();
  const units = useUnits(open ? workspaceId : undefined);
  const { addLines, updateLine } = mutations;
  const [draft, setDraft] = useState<Draft>(() => draftOf(line));
  const [opened, setOpened] = useState<Draft>(draft);
  const [error, setError] = useState<string | null>(null);
  const others = useEditConflict();

  // biome-ignore lint/correctness/useExhaustiveDependencies: refilled when the dialog opens, not when the order refetches under it
  useEffect(() => {
    if (!open) return;
    const fresh = draftOf(line);
    setOpened(fresh);
    setDraft(fresh);
    setError(null);
  }, [open]);

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));

  // What arrived fixes the item and the unit; the API refuses it too.
  const arrived = line !== null && Number(line.receivedQuantity) > 0;
  const quantity = useDeferredValue(draft.quantity);
  const itemId = draft.kind === "item" ? (draft.item?.id ?? null) : null;
  const defaults = useLineDefaults(
    workspaceId,
    order.id,
    open && itemId
      ? {
          itemId,
          ...(isQuantity(quantity) ? { quantity } : {}),
          ...(draft.unitId ? { unitId: draft.unitId } : {}),
        }
      : null,
  );
  const offered = itemId && !defaults.isError ? defaults.data : undefined;
  const itemUnit = offered?.itemUnitCode || draft.item?.unit.code || "";
  const unitId = draft.unitId ?? offered?.unitId ?? null;
  const unit = units.data?.units.find((entry) => entry.id === unitId);
  const unitCode = unit?.code ?? offered?.unitCode ?? line?.unitCode ?? "";
  const factor = draft.factor || trimZeros(offered?.conversionFactor ?? "");
  // A unit the API can't convert: it must be typed.
  const factorUnknown = Boolean(itemId && draft.unitId && defaults.isError);
  const showFactor = Boolean(
    itemId && unitCode && (unitCode !== itemUnit || factorUnknown),
  );
  const listPrice =
    offered?.unitPrice && Number(offered.unitPrice) > 0
      ? trimZeros(offered.unitPrice)
      : null;
  const price = draft.unitPrice ?? listPrice ?? "";
  const pending = others.checking || addLines.isPending || updateLine.isPending;
  const ready =
    isQuantity(draft.quantity) &&
    (draft.kind === "item"
      ? itemId !== null
      : draft.description.trim() !== "") &&
    !(factorUnknown && !draft.factor.trim());

  const submit = async () => {
    setError(null);
    if (line) {
      const met = await others.check(opened, draft, async () => {
        const now = await getOrder({ workspaceId, orderId: order.id });
        const saved = now.lines.find((one) => one.id === line.id);
        return saved
          ? { form: draftOf(saved), updatedAt: now.updatedAt }
          : null;
      });
      if (met) {
        setOpened(met.latest);
        setDraft(met.draft);
        setError(met.message);
        return;
      }
    }
    const input: OrderLineInput = {
      kind:
        draft.kind === "item"
          ? "item"
          : line?.kind === "service"
            ? "service"
            : "text",
      itemId,
      quantity: draft.quantity,
      description: orNull(draft.description),
      supplierPartNumber: orNull(draft.partNumber),
      unitId: draft.unitId ?? (line ? unitId : undefined),
      ...(itemId && draft.factor.trim()
        ? { conversionFactor: typedDecimal(draft.factor) }
        : {}),
      // Nothing typed: the API reads the supplier's price list for the final
      // quantity, not the price that was on screen a moment ago.
      unitPrice: draft.unitPrice?.trim() ? typedDecimal(draft.unitPrice) : null,
      setupPrice: typedDecimal(draft.setupPrice) || "0",
      requiredDate: draft.requiredDate || null,
      note: orNull(draft.note),
      // Only when picked anew: a saved line keeps the rate it was given.
      ...(draft.taxCodeId !== (line?.taxCodeId ?? null)
        ? { taxCodeId: draft.taxCodeId }
        : {}),
    };
    const done = {
      onSuccess: () => {
        toast.success(
          line
            ? t("purchasing:orders.toast.lineSaved")
            : t("purchasing:orders.toast.lineAdded"),
        );
        onOpenChange(false);
      },
      onError: (caught: unknown) => {
        if (others.late(caught, () => void submit())) return;
        setError(explain(caught));
      },
    };
    if (line) {
      updateLine.mutate(
        { lineId: line.id, input: { ...input, readAt: others.readAt() } },
        done,
      );
    } else addLines.mutate([input], done);
  };

  return (
    <FormDialog
      className="sm:max-w-xl"
      open={open}
      onOpenChange={onOpenChange}
      title={
        line
          ? t("purchasing:orders.lineForm.editTitle")
          : t("purchasing:orders.lineForm.newTitle")
      }
      description={
        arrived ? t("purchasing:orders.lineForm.arrivedNote") : undefined
      }
      submitLabel={
        line
          ? t("purchasing:orders.lineForm.save")
          : t("purchasing:orders.lineForm.add")
      }
      submitDisabled={!ready}
      pending={pending}
      error={error}
      onSubmit={() => void submit()}
    >
      {!arrived && (
        <div className="grid gap-4 sm:grid-cols-[10rem_minmax(0,1fr)]">
          <FormField
            id={id("kind")}
            label={t("purchasing:orders.lineForm.kind")}
          >
            <OptionSelect
              id={id("kind")}
              value={draft.kind}
              options={[
                { value: "item", label: t("purchasing:orders.lineForm.item") },
                {
                  value: "other",
                  label: t("purchasing:orders.lineForm.other"),
                },
              ]}
              onChange={(value) =>
                setDraft((current) => ({
                  ...current,
                  kind: value === "other" ? "other" : "item",
                  unitId: null,
                  factor: "",
                  unitPrice: null,
                }))
              }
            />
          </FormField>
          {draft.kind === "item" && (
            <FormField
              id={id("item")}
              label={t("purchasing:orders.lineForm.item")}
            >
              <PurchaseItemPicker
                id={id("item")}
                workspaceId={workspaceId}
                value={draft.item}
                className="w-full"
                onChange={(item) =>
                  // Another item: its own name, unit, part number and price.
                  setDraft((current) => ({
                    ...current,
                    item,
                    description: "",
                    partNumber: "",
                    unitId: null,
                    factor: "",
                    unitPrice: null,
                  }))
                }
              />
            </FormField>
          )}
        </div>
      )}
      <FormField
        id={id("description")}
        label={t("purchasing:orders.lineForm.description")}
      >
        <Input
          id={id("description")}
          value={draft.description}
          maxLength={500}
          autoComplete="off"
          required={draft.kind === "other"}
          placeholder={
            draft.kind === "item" ? (offered?.description ?? "") : undefined
          }
          onChange={(event) => set("description", event.target.value)}
        />
      </FormField>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          id={id("quantity")}
          label={t("purchasing:orders.lines.quantity")}
        >
          <QuantityInput
            id={id("quantity")}
            value={draft.quantity}
            unitCode={unitCode}
            decimals={unit?.decimals}
            invalid={draft.quantity !== "" && !isQuantity(draft.quantity)}
            onChange={(value) => set("quantity", value)}
          />
        </FormField>
        <FormField id={id("unit")} label={t("purchasing:orders.lineForm.unit")}>
          <OptionSelect
            id={id("unit")}
            value={unitId}
            disabled={arrived}
            noneLabel={
              draft.kind === "other"
                ? t("purchasing:orders.lineForm.noUnit")
                : undefined
            }
            options={(units.data?.units ?? []).map((entry) => ({
              value: entry.id,
              label:
                entry.code === entry.name
                  ? entry.code
                  : `${entry.code} · ${entry.name}`,
            }))}
            onChange={(value) =>
              setDraft((current) => ({
                ...current,
                unitId: value,
                factor: "",
                unitPrice: current.unitPrice,
              }))
            }
          />
        </FormField>
        {showFactor && (
          <FormField
            id={id("factor")}
            className="sm:col-span-2"
            label={t("purchasing:orders.lineForm.factor", {
              itemUnit,
              unit: unitCode,
            })}
            hint={
              factorUnknown
                ? t("purchasing:orders.lineForm.factorNeeded")
                : t("purchasing:orders.lineForm.factorHint")
            }
          >
            <Input
              id={id("factor")}
              inputMode="decimal"
              autoComplete="off"
              disabled={arrived}
              aria-invalid={(factorUnknown && !draft.factor) || undefined}
              value={factor}
              maxLength={24}
              onChange={(event) => set("factor", event.target.value)}
            />
          </FormField>
        )}
        <FormField
          id={id("price")}
          label={
            unitCode
              ? t("purchasing:orders.lineForm.pricePer", { unit: unitCode })
              : t("purchasing:orders.lines.unitPrice")
          }
          hint={
            listPrice && draft.unitPrice !== null && price !== listPrice ? (
              <span className="inline-flex flex-wrap items-center gap-x-1.5">
                {t("purchasing:orders.lineForm.listPrice", {
                  price: formatAmount(
                    listPrice,
                    order.currency,
                    i18n.resolvedLanguage,
                    6,
                  ),
                })}
                <Button
                  type="button"
                  variant="link"
                  size="xs"
                  className="h-auto p-0 pointer-coarse:min-h-11"
                  onClick={() => set("unitPrice", null)}
                >
                  {t("purchasing:orders.lineForm.useListPrice")}
                </Button>
              </span>
            ) : listPrice && draft.unitPrice === null ? (
              t("purchasing:orders.lineForm.fromList")
            ) : undefined
          }
        >
          <PriceInput
            id={id("price")}
            value={price}
            currency={order.currency}
            placeholder="0"
            onChange={(value) => set("unitPrice", value)}
          />
        </FormField>
        <FormField
          id={id("setup")}
          label={t("purchasing:orders.lineForm.setupPrice")}
          hint={t("purchasing:orders.lineForm.setupHint")}
        >
          <PriceInput
            id={id("setup")}
            value={draft.setupPrice}
            currency={order.currency}
            onChange={(value) => set("setupPrice", value)}
          />
        </FormField>
        <TaxCodeField
          id={id("tax")}
          workspaceId={workspaceId}
          side="purchase"
          enabled={open}
          value={draft.taxCodeId}
          onChange={(value) => set("taxCodeId", value)}
        />
        <FormField
          id={id("part")}
          label={t("purchasing:orders.lineForm.partNumber")}
        >
          <Input
            id={id("part")}
            value={draft.partNumber}
            maxLength={200}
            autoComplete="off"
            placeholder={offered?.supplierPartNumber ?? undefined}
            onChange={(event) => set("partNumber", event.target.value)}
          />
        </FormField>
        <FormField
          id={id("required")}
          label={t("purchasing:orders.lineForm.requiredDate")}
        >
          <Input
            id={id("required")}
            type="date"
            value={draft.requiredDate}
            onChange={(event) => set("requiredDate", event.target.value)}
          />
        </FormField>
      </div>
      <FormField
        id={id("note")}
        label={t("purchasing:orders.lineForm.note")}
        hint={t("purchasing:orders.lineForm.noteHint")}
      >
        <Textarea
          id={id("note")}
          rows={2}
          maxLength={2_000}
          value={draft.note}
          onChange={(event) => set("note", event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

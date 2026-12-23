import { useDeferredValue, useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { PreflightDialog } from "@/components/app-record/preflight-dialog";
import { useAskedSave } from "@/components/customers/customer-ui";
import { TaxCodeField } from "@/components/finance/tax-code-field";
import { QuantityInput } from "@/components/inventory/pickers";
import { isQuantity } from "@/components/inventory/quantity";
import { OptionSelect } from "@/components/maintenance/maintenance-common";
import { formatAmount, PriceInput } from "@/components/purchasing/price";
import {
  type PurchaseItem,
  PurchaseItemPicker,
} from "@/components/purchasing/purchase-item-picker";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { trimZeros } from "@/components/purchasing/quote-ui";
import { FormField, orNull } from "@/components/purchasing/supplier-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { Invoice, InvoiceLine } from "@/fetchers/sales/invoices";
import type { InvoiceMutations } from "@/hooks/mutations/sales/use-invoice-mutations";
import { useInvoiceLineDefaults } from "@/hooks/queries/sales/use-invoices";
import { useUnits } from "@/hooks/queries/unit/use-units";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import { typedDecimal } from "@/lib/typed-decimal";
import { useInvoiceError, useInvoiceProblem } from "./invoice-ui";

type Draft = {
  kind: "item" | "other";
  item: PurchaseItem | null;
  description: string;
  quantity: string;
  unitId: string | null;
  /** Null until typed: the customer's price then counts. */
  unitPrice: string | null;
  discount: string;
  partNumber: string;
  taxCodeId: string | null;
};

const draftOf = (line: InvoiceLine | null, items: boolean): Draft => ({
  kind: items && (!line || line.item) ? "item" : "other",
  item: line?.item
    ? {
        ...line.item,
        revision: "",
        unit: { id: "", code: line.unitCode ?? "" } as PurchaseItem["unit"],
      }
    : null,
  description: line?.description ?? "",
  quantity: line ? trimZeros(line.quantity) : "1",
  unitId: line?.unitId ?? null,
  unitPrice: line ? trimZeros(line.unitPrice) : null,
  discount:
    line?.discountPercent && Number(line.discountPercent) > 0
      ? trimZeros(line.discountPercent)
      : "",
  partNumber: line?.customerPartNumber ?? "",
  taxCodeId: line?.taxCodeId ?? null,
});

/**
 * Adds a line, or changes one. An item brings its name, unit and the
 * customer's price for the quantity; all of it can be typed over.
 */
export function InvoiceLineDialog({
  workspaceId,
  invoice,
  line,
  mutations,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  invoice: Invoice;
  /** Null: a new line. */
  line: InvoiceLine | null;
  mutations: Pick<InvoiceMutations, "addLine" | "updateLine">;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t, i18n } = useTranslation();
  const baseId = useId();
  const id = (field: string) => `${baseId}-${field}`;
  const { canReadItems } = useWorkspacePermission();
  const describe = useInvoiceProblem();
  const explain = useInvoiceError();
  const units = useUnits(open ? workspaceId : undefined);
  const { addLine, updateLine } = mutations;
  const [draft, setDraft] = useState<Draft>(() =>
    draftOf(line, canReadItems()),
  );
  const [error, setError] = useState<string | null>(null);
  const asked = useAskedSave<Invoice>((caught) => setError(explain(caught)));

  // biome-ignore lint/correctness/useExhaustiveDependencies: refilled when the dialog opens, not when the invoice refetches under it
  useEffect(() => {
    if (!open) return;
    setDraft(draftOf(line, canReadItems()));
    setError(null);
  }, [open]);

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));

  const quantity = useDeferredValue(draft.quantity);
  const itemId = draft.kind === "item" ? (draft.item?.id ?? null) : null;
  // An order's price was agreed; nothing is looked up for its lines.
  const ofOrder = Boolean(line?.orderLine);
  const defaults = useInvoiceLineDefaults(
    workspaceId,
    invoice.id,
    open && itemId && !ofOrder
      ? { itemId, ...(isQuantity(quantity) ? { quantity } : {}) }
      : null,
  );
  const offered = itemId && !defaults.isError ? defaults.data : undefined;
  const unitId = draft.unitId ?? offered?.unitId ?? null;
  const unit = units.data?.units.find((entry) => entry.id === unitId);
  const unitCode = unit?.code ?? offered?.unitCode ?? line?.unitCode ?? "";
  const listPrice =
    offered?.unitPrice && Number(offered.unitPrice) > 0
      ? trimZeros(offered.unitPrice)
      : null;
  const price = draft.unitPrice ?? listPrice ?? "";
  const ready =
    isQuantity(draft.quantity) &&
    (draft.kind === "item" ? itemId !== null : draft.description.trim() !== "");

  const submit = () => {
    setError(null);
    const prices = invoice.pricesHidden
      ? {}
      : {
          discountPercent: typedDecimal(draft.discount) || "0",
          // Nothing typed: the API reads the customer's price for the final
          // quantity.
          ...(draft.unitPrice === null
            ? {}
            : { unitPrice: typedDecimal(draft.unitPrice) || "0" }),
        };
    const input = {
      ...(ofOrder ? {} : { itemId }),
      quantity: draft.quantity,
      description: orNull(draft.description),
      customerPartNumber:
        orNull(draft.partNumber) ??
        (line ? null : (offered?.customerPartNumber ?? null)),
      ...(unitId ? { unitId } : {}),
      ...prices,
      // Only when picked anew: a saved line keeps the rate it was given.
      ...(draft.taxCodeId !== (line?.taxCodeId ?? null)
        ? { taxCodeId: draft.taxCodeId }
        : {}),
    };
    void asked.save(async (acknowledgedWarnings) => {
      const saved = line
        ? await updateLine.mutateAsync({
            lineId: line.id,
            input: { ...input, acknowledgedWarnings },
          })
        : await addLine.mutateAsync(input);
      toast.success(
        line
          ? t("sales:invoices.toast.lineSaved")
          : t("sales:invoices.toast.lineAdded"),
      );
      onOpenChange(false);
      return saved;
    });
  };

  return (
    <>
      <FormDialog
        className="sm:max-w-xl"
        open={open}
        onOpenChange={onOpenChange}
        title={
          line
            ? t("sales:invoices.lines.editTitle")
            : t("sales:invoices.lines.newTitle")
        }
        submitLabel={
          line ? t("sales:invoices.lines.save") : t("sales:invoices.lines.add")
        }
        submitDisabled={!ready}
        pending={addLine.isPending || updateLine.isPending}
        error={error}
        onSubmit={submit}
      >
        {!ofOrder && canReadItems() && (
          <div className="grid gap-4 sm:grid-cols-[10rem_minmax(0,1fr)]">
            <FormField id={id("kind")} label={t("sales:invoices.lines.kind")}>
              <OptionSelect
                id={id("kind")}
                value={draft.kind}
                options={[
                  { value: "item", label: t("sales:invoices.lines.item") },
                  { value: "other", label: t("sales:invoices.lines.other") },
                ]}
                onChange={(value) =>
                  setDraft((current) => ({
                    ...current,
                    kind: value === "other" ? "other" : "item",
                    unitId: null,
                    unitPrice: null,
                  }))
                }
              />
            </FormField>
            {draft.kind === "item" && (
              <FormField id={id("item")} label={t("sales:invoices.lines.item")}>
                <PurchaseItemPicker
                  id={id("item")}
                  workspaceId={workspaceId}
                  value={draft.item}
                  className="w-full"
                  onChange={(item) =>
                    // Another item: its own name, unit, number and price.
                    setDraft((current) => ({
                      ...current,
                      item,
                      description: "",
                      partNumber: "",
                      unitId: null,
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
          label={t("sales:invoices.lines.description")}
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
            label={t("sales:invoices.lines.quantity")}
          >
            <QuantityInput
              id={id("quantity")}
              value={draft.quantity}
              unitCode={unitCode}
              invalid={draft.quantity !== "" && !isQuantity(draft.quantity)}
              onChange={(value) => set("quantity", value)}
            />
          </FormField>
          <FormField id={id("unit")} label={t("sales:invoices.lines.unit")}>
            <OptionSelect
              id={id("unit")}
              value={unitId}
              disabled={ofOrder}
              noneLabel={
                draft.kind === "other"
                  ? t("sales:invoices.lines.noUnit")
                  : undefined
              }
              options={(units.data?.units ?? []).map((entry) => ({
                value: entry.id,
                label:
                  entry.code === entry.name
                    ? entry.code
                    : `${entry.code} · ${entry.name}`,
              }))}
              onChange={(value) => set("unitId", value)}
            />
          </FormField>
          {!invoice.pricesHidden && (
            <>
              <FormField
                id={id("price")}
                label={
                  unitCode
                    ? t("sales:invoices.lines.pricePer", { unit: unitCode })
                    : t("sales:invoices.lines.unitPrice")
                }
                hint={
                  listPrice && draft.unitPrice === null ? (
                    t("sales:invoices.lines.fromList")
                  ) : listPrice && price !== listPrice ? (
                    <span className="inline-flex flex-wrap items-center gap-x-1.5">
                      {t("sales:invoices.lines.listPrice", {
                        price: formatAmount(
                          listPrice,
                          invoice.currency,
                          i18n.resolvedLanguage,
                          6,
                        ),
                      })}
                      <Button
                        type="button"
                        variant="link"
                        size="xs"
                        className="h-auto p-0 pointer-coarse:min-h-11"
                        onClick={() => set("unitPrice", listPrice)}
                      >
                        {t("sales:invoices.lines.useListPrice")}
                      </Button>
                    </span>
                  ) : undefined
                }
              >
                <PriceInput
                  id={id("price")}
                  value={price}
                  currency={invoice.currency}
                  placeholder="0"
                  onChange={(value) => set("unitPrice", value)}
                />
              </FormField>
              <FormField
                id={id("discount")}
                label={t("sales:invoices.lines.discountPercent")}
              >
                <Input
                  id={id("discount")}
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder="0"
                  maxLength={10}
                  value={draft.discount}
                  onChange={(event) => set("discount", event.target.value)}
                />
              </FormField>
            </>
          )}
          <TaxCodeField
            id={id("tax")}
            workspaceId={workspaceId}
            side="sales"
            enabled={open}
            value={draft.taxCodeId}
            onChange={(value) => set("taxCodeId", value)}
          />
          <FormField
            id={id("part")}
            label={t("sales:invoices.lines.customerPart")}
            className="sm:col-span-2"
          >
            <Input
              id={id("part")}
              value={draft.partNumber}
              maxLength={200}
              autoComplete="off"
              placeholder={offered?.customerPartNumber ?? undefined}
              onChange={(event) => set("partNumber", event.target.value)}
            />
          </FormField>
        </div>
      </FormDialog>
      <PreflightDialog {...asked.dialogProps} describe={describe} />
    </>
  );
}

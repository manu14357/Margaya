import { useDeferredValue, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useEditConflict } from "@/components/app-record/edit-conflict";
import { PreflightDialog } from "@/components/app-record/preflight-dialog";
import { useAskedSave } from "@/components/customers/customer-ui";
import { TaxCodeField } from "@/components/finance/tax-code-field";
import { submissionKey } from "@/components/inventory/count-errors";
import { QuantityInput } from "@/components/inventory/pickers";
import { isQuantity } from "@/components/inventory/quantity";
import { OptionSelect } from "@/components/maintenance/maintenance-common";
import {
  DeliveryCheckButton,
  PromisedDateAlert,
} from "@/components/material-planning/delivery-check";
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
import { Textarea } from "@/components/ui/textarea";
import type {
  SalesOrder,
  SalesOrderLine,
  SalesOrderLineInput,
} from "@/fetchers/sales/orders";
import { getSalesOrder } from "@/fetchers/sales/orders";
import type { SalesOrderMutations } from "@/hooks/mutations/sales/use-sales-order-mutations";
import { useSalesOrderLineDefaults } from "@/hooks/queries/sales/use-sales-orders";
import { useUnits } from "@/hooks/queries/unit/use-units";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import { typedDecimal } from "@/lib/typed-decimal";
import {
  can,
  lineName,
  useSalesOrderError,
  useSalesOrderProblem,
} from "./order-ui";

// An item, something without an item number, or an amount billed once.
type Kind = "item" | "other" | "charge";
type Draft = {
  kind: Kind;
  item: PurchaseItem | null;
  description: string;
  quantity: string;
  unitId: string | null;
  /** Null until typed: the customer's price then counts. */
  unitPrice: string | null;
  discount: string;
  partNumber: string;
  promisedDate: string;
  fulfilment: "stock" | "make" | "buy";
  note: string;
  taxCodeId: string | null;
};

const draftOf = (line: SalesOrderLine | null, items: boolean): Draft => ({
  kind: line
    ? line.kind === "charge"
      ? "charge"
      : line.item
        ? "item"
        : "other"
    : items
      ? "item"
      : "other",
  item: line?.item
    ? {
        id: line.item.id,
        number: line.item.number,
        name: line.item.name,
        revision: "",
        unit: { id: "", code: line.item.unitCode } as PurchaseItem["unit"],
      }
    : null,
  description: line?.description ?? "",
  quantity: line ? trimZeros(line.quantity) : "1",
  unitId: line?.unitId ?? null,
  unitPrice: line?.unitPrice ? trimZeros(line.unitPrice) : null,
  discount:
    line?.discountPercent && Number(line.discountPercent) > 0
      ? trimZeros(line.discountPercent)
      : "",
  partNumber: line?.customerPartNumber ?? "",
  promisedDate: line?.promisedDate ?? "",
  fulfilment: line?.fulfilment ?? "stock",
  note: line?.note ?? "",
  taxCodeId: line?.taxCodeId ?? null,
});

/**
 * Adds a line, or changes one. An item brings its name, the customer's part
 * number and their price for the quantity. Once the order is confirmed, a
 * line keeps what was agreed: only its promised day and note change.
 */
export function SalesOrderLineDialog({
  workspaceId,
  order,
  line,
  mutations,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  order: SalesOrder;
  /** Null: a new line. */
  line: SalesOrderLine | null;
  mutations: Pick<SalesOrderMutations, "addLines" | "updateLine">;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t, i18n } = useTranslation();
  const baseId = useId();
  const id = (field: string) => `${baseId}-${field}`;
  const { canReadItems } = useWorkspacePermission();
  const describe = useSalesOrderProblem();
  const explain = useSalesOrderError();
  const units = useUnits(open ? workspaceId : undefined);
  const { addLines, updateLine } = mutations;
  const [draft, setDraft] = useState<Draft>(() =>
    draftOf(line, canReadItems()),
  );
  const [opened, setOpened] = useState<Draft>(draft);
  const [error, setError] = useState<string | null>(null);
  const others = useEditConflict();
  const asked = useAskedSave<SalesOrder>((caught) => {
    if (others.late(caught, () => void submit())) return;
    setError(explain(caught));
  });
  // One key per opening: a double click adds one line.
  const key = useRef(submissionKey());

  // biome-ignore lint/correctness/useExhaustiveDependencies: refilled when the dialog opens, not when the order refetches under it
  useEffect(() => {
    if (!open) return;
    key.current = submissionKey();
    const fresh = draftOf(line, canReadItems());
    setOpened(fresh);
    setDraft(fresh);
    setError(null);
  }, [open]);

  const set = <K extends keyof Draft>(field: K, value: Draft[K]) =>
    setDraft((current) => ({ ...current, [field]: value }));

  // What was agreed is fixed once the order is confirmed.
  const fixed = line !== null && !can(order, "edit");
  const quantity = useDeferredValue(draft.quantity);
  const itemId = draft.kind === "item" ? (draft.item?.id ?? null) : null;
  const defaults = useSalesOrderLineDefaults(
    workspaceId,
    order.id,
    open && itemId && !fixed
      ? { itemId, ...(isQuantity(quantity) ? { quantity } : {}) }
      : null,
  );
  const offered = itemId && !defaults.isError ? defaults.data : undefined;
  const unit = units.data?.units.find((entry) => entry.id === draft.unitId);
  // An item is sold in its own unit.
  const unitCode = itemId
    ? (offered?.unitCode ?? draft.item?.unit.code ?? "")
    : (unit?.code ?? "");
  const listPrice =
    offered?.unitPrice && Number(offered.unitPrice) > 0
      ? trimZeros(offered.unitPrice)
      : null;
  const price = draft.unitPrice ?? listPrice ?? "";
  const ready =
    fixed ||
    (isQuantity(draft.quantity) &&
      (draft.kind === "item"
        ? itemId !== null
        : draft.description.trim() !== ""));

  const submit = async () => {
    setError(null);
    if (line) {
      const met = await others.check(opened, draft, async () => {
        const now = await getSalesOrder({ workspaceId, orderId: order.id });
        const saved = now.lines.find((one) => one.id === line.id);
        return saved
          ? { form: draftOf(saved, canReadItems()), updatedAt: now.updatedAt }
          : null;
      });
      if (met) {
        setOpened(met.latest);
        setDraft(met.draft);
        setError(met.message);
        return;
      }
    }
    const own: SalesOrderLineInput = {
      promisedDate: draft.promisedDate || null,
      note: orNull(draft.note),
    };
    const prices = order.pricesHidden
      ? {}
      : {
          discountPercent: typedDecimal(draft.discount) || "0",
          // Nothing typed: the API reads the customer's price for the
          // final quantity.
          ...(draft.unitPrice === null
            ? {}
            : { unitPrice: typedDecimal(draft.unitPrice) || "0" }),
        };
    const input: SalesOrderLineInput = fixed
      ? own
      : {
          ...own,
          kind: draft.kind === "charge" ? "charge" : "item",
          itemId,
          quantity: draft.quantity,
          description: orNull(draft.description),
          customerPartNumber:
            orNull(draft.partNumber) ??
            (line ? null : (offered?.customerPartNumber ?? null)),
          ...(itemId ? {} : { unitId: draft.unitId }),
          ...(draft.kind === "charge" ? {} : { fulfilment: draft.fulfilment }),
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
            input: { ...input, readAt: others.readAt() },
          })
        : await addLines.mutateAsync({
            lines: [input],
            acknowledgedWarnings,
            idempotencyKey: key.current,
          });
      toast.success(
        line
          ? t("sales:orders.toast.lineSaved")
          : saved.needsApproval
            ? t("sales:orders.toast.lineNeedsApproval")
            : t("sales:orders.toast.lineAdded"),
      );
      onOpenChange(false);
      return saved;
    });
  };

  const delivery =
    itemId && isQuantity(quantity)
      ? {
          itemId,
          quantity,
          salesOrderId: order.id,
          ...(order.site ? { siteId: order.site.id } : {}),
          ...(draft.promisedDate || order.promisedDate
            ? { date: draft.promisedDate || (order.promisedDate ?? "") }
            : {}),
        }
      : null;

  const own = (
    <>
      <FormField
        id={id("promised")}
        label={t("sales:orders.fields.promisedDate")}
        hint={
          !draft.promisedDate && order.promisedDate
            ? t("sales:orders.lines.promisedHint")
            : undefined
        }
      >
        <div className="flex items-center gap-1">
          <Input
            id={id("promised")}
            type="date"
            value={draft.promisedDate}
            onChange={(event) => set("promisedDate", event.target.value)}
          />
          {/* When it could leave, from Planning. */}
          <DeliveryCheckButton workspaceId={workspaceId} query={delivery} />
        </div>
      </FormField>
      {/* Said by itself when the day promised can't be met. */}
      <PromisedDateAlert
        workspaceId={workspaceId}
        query={delivery}
        onUseDate={(day) => set("promisedDate", day)}
      />
      <FormField
        id={id("note")}
        label={t("sales:orders.lines.note")}
        hint={t("sales:orders.lines.noteHint")}
        className="sm:col-span-2"
      >
        <Textarea
          id={id("note")}
          rows={2}
          maxLength={500}
          value={draft.note}
          onChange={(event) => set("note", event.target.value)}
        />
      </FormField>
    </>
  );

  return (
    <>
      <FormDialog
        className="sm:max-w-xl"
        open={open}
        onOpenChange={onOpenChange}
        title={
          line
            ? t("sales:orders.lines.editTitle")
            : t("sales:orders.lines.newTitle")
        }
        description={
          fixed
            ? t("sales:orders.lines.fixedNote", { name: lineName(line) })
            : order.status !== "draft"
              ? t("sales:orders.lines.lateNote")
              : undefined
        }
        submitLabel={
          line ? t("sales:orders.lines.save") : t("sales:orders.lines.add")
        }
        submitDisabled={!ready}
        pending={others.checking || addLines.isPending || updateLine.isPending}
        error={error}
        onSubmit={() => void submit()}
      >
        {fixed ? (
          <div className="grid gap-4 sm:grid-cols-2">{own}</div>
        ) : (
          <>
            <div className="grid gap-4 sm:grid-cols-[10rem_minmax(0,1fr)]">
              <FormField id={id("kind")} label={t("sales:orders.lines.kind")}>
                <OptionSelect
                  id={id("kind")}
                  value={draft.kind}
                  options={[
                    ...(canReadItems()
                      ? [
                          {
                            value: "item",
                            label: t("sales:orders.lines.item"),
                          },
                        ]
                      : []),
                    { value: "other", label: t("sales:orders.lines.other") },
                    { value: "charge", label: t("sales:orders.lines.charge") },
                  ]}
                  onChange={(value) =>
                    setDraft((current) => ({
                      ...current,
                      kind: (value ?? "item") as Kind,
                      unitId: null,
                      unitPrice: null,
                    }))
                  }
                />
              </FormField>
              {draft.kind === "item" ? (
                <FormField id={id("item")} label={t("sales:orders.lines.item")}>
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
              ) : (
                draft.kind === "charge" && (
                  <p className="self-end pb-2 text-muted-foreground text-xs">
                    {t("sales:orders.lines.chargeHint")}
                  </p>
                )
              )}
            </div>
            <FormField
              id={id("description")}
              label={t("sales:orders.lines.description")}
            >
              <Input
                id={id("description")}
                value={draft.description}
                maxLength={500}
                autoComplete="off"
                required={draft.kind !== "item"}
                placeholder={
                  draft.kind === "item"
                    ? (offered?.description ?? "")
                    : undefined
                }
                onChange={(event) => set("description", event.target.value)}
              />
            </FormField>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField
                id={id("quantity")}
                label={t("sales:orders.lines.quantity")}
              >
                <QuantityInput
                  id={id("quantity")}
                  value={draft.quantity}
                  unitCode={unitCode}
                  invalid={draft.quantity !== "" && !isQuantity(draft.quantity)}
                  onChange={(value) => set("quantity", value)}
                />
              </FormField>
              {draft.kind !== "item" && (
                <FormField id={id("unit")} label={t("sales:orders.lines.unit")}>
                  <OptionSelect
                    id={id("unit")}
                    value={draft.unitId}
                    noneLabel={t("sales:orders.lines.noUnit")}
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
              )}
              {!order.pricesHidden && (
                <>
                  <FormField
                    id={id("price")}
                    label={
                      unitCode
                        ? t("sales:orders.lines.pricePer", { unit: unitCode })
                        : t("sales:orders.lines.unitPrice")
                    }
                    hint={
                      listPrice && draft.unitPrice === null ? (
                        t("sales:orders.lines.fromList")
                      ) : listPrice && price !== listPrice ? (
                        <span className="inline-flex flex-wrap items-center gap-x-1.5">
                          {t("sales:orders.lines.listPrice", {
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
                            onClick={() => set("unitPrice", listPrice)}
                          >
                            {t("sales:orders.lines.useListPrice")}
                          </Button>
                        </span>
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
                    id={id("discount")}
                    label={t("sales:orders.lines.discountPercent")}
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
              {draft.kind !== "charge" && (
                <FormField
                  id={id("fulfilment")}
                  label={t("sales:orders.lines.fulfilment")}
                >
                  <OptionSelect
                    id={id("fulfilment")}
                    value={draft.fulfilment}
                    options={[
                      {
                        value: "stock",
                        label: t("sales:orders.lines.fulfilments.stock"),
                      },
                      {
                        value: "make",
                        label: t("sales:orders.lines.fulfilments.make"),
                      },
                      {
                        value: "buy",
                        label: t("sales:orders.lines.fulfilments.buy"),
                      },
                    ]}
                    onChange={(value) =>
                      set(
                        "fulfilment",
                        (value ?? "stock") as Draft["fulfilment"],
                      )
                    }
                  />
                </FormField>
              )}
              {draft.kind === "item" && (
                <FormField
                  id={id("part")}
                  label={t("sales:orders.lines.customerPart")}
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
              )}
              {own}
            </div>
          </>
        )}
      </FormDialog>
      <PreflightDialog {...asked.dialogProps} describe={describe} />
    </>
  );
}

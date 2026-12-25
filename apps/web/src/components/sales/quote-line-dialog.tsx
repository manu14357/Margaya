import { Plus, X } from "lucide-react";
import { useDeferredValue, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useEditConflict } from "@/components/app-record/edit-conflict";
import { PreflightDialog } from "@/components/app-record/preflight-dialog";
import { useAskedSave } from "@/components/customers/customer-ui";
import { TaxCodeField } from "@/components/finance/tax-code-field";
import { QuantityInput } from "@/components/inventory/pickers";
import { isQuantity } from "@/components/inventory/quantity";
import { OptionSelect } from "@/components/maintenance/maintenance-common";
import {
  DeliveryCheckButton,
  LeadTimeAlert,
} from "@/components/material-planning/delivery-check";
import { formatAmount, PriceInput } from "@/components/purchasing/price";
import { PurchaseItemPicker } from "@/components/purchasing/purchase-item-picker";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { trimZeros } from "@/components/purchasing/quote-ui";
import { FormField, readDays } from "@/components/purchasing/supplier-ui";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { Quote, QuoteLine } from "@/fetchers/sales/quotes";
import { getQuote } from "@/fetchers/sales/quotes";
import type { QuoteMutations } from "@/hooks/mutations/sales/use-quote-mutations";
import { useCustomerPrice } from "@/hooks/queries/customers/use-price-lists";
import { useSalesReasonOptions } from "@/hooks/queries/sales/use-quotes";
import { useUnits } from "@/hooks/queries/unit/use-units";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import { toast } from "@/lib/toast";
import { typedDecimal } from "@/lib/typed-decimal";
import {
  type BreakDraft,
  type LineDraft,
  type LineKind,
  MAX_BREAKS,
  newBreak,
  quoteLineDraft,
  quoteLineInput,
} from "./quote-line-draft";
import { useQuoteError, useQuoteProblem } from "./quote-ui";

/** Adds a line, or changes one: an item, other work, or a one-off charge. */
export function QuoteLineDialog({
  workspaceId,
  quote,
  line,
  mutations,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  quote: Quote;
  /** Null: a new line. */
  line: QuoteLine | null;
  mutations: Pick<QuoteMutations, "addLines" | "updateLine">;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const id = (field: string) => `${baseId}-${field}`;
  const { canReadItems } = useWorkspacePermission();
  const describe = useQuoteProblem();
  const explain = useQuoteError();
  const units = useUnits(open ? workspaceId : undefined);
  const { addLines, updateLine } = mutations;
  // Mounted anew for each line, so a refetched quote never overwrites typing.
  const [before, setBefore] = useState(() =>
    quoteLineDraft(line, canReadItems()),
  );
  const [draft, setDraft] = useState<LineDraft>(before);
  const [error, setError] = useState<string | null>(null);
  const others = useEditConflict();
  const reasons = useSalesReasonOptions(
    workspaceId,
    "no_quote",
    open && draft.noQuote,
  );
  const asked = useAskedSave<Quote>((caught) => {
    if (others.late(caught, () => void submit())) return;
    setError(explain(caught));
  });

  const set = <K extends keyof LineDraft>(key: K, value: LineDraft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));
  const setBreak = (key: string, patch: Partial<BreakDraft>) =>
    setDraft((current) => ({
      ...current,
      breaks: current.breaks.map((entry) =>
        entry.key === key ? { ...entry, ...patch } : entry,
      ),
    }));

  const sees = { prices: !quote.pricesHidden, costs: !quote.costsHidden };
  const charge = draft.kind === "charge";
  const itemId = draft.kind === "item" ? (draft.item?.id ?? null) : null;
  const unit = units.data?.units.find((entry) => entry.id === draft.unitId);
  const unitCode =
    draft.kind === "item" ? (draft.item?.unit.code ?? "") : (unit?.code ?? "");
  const quantities = draft.breaks.map((entry) =>
    trimZeros(typedDecimal(entry.quantity)),
  );
  const twice =
    !charge &&
    quantities.some(
      (value, index) => value !== "" && quantities.indexOf(value) !== index,
    );
  const named =
    draft.kind === "item" ? itemId !== null : draft.description.trim() !== "";
  const ready =
    named &&
    (charge ||
      draft.noQuote ||
      (!twice &&
        draft.breaks.every(
          (entry) =>
            isQuantity(typedDecimal(entry.quantity)) &&
            readDays(entry.leadTime) !== undefined,
        )));

  const submit = async () => {
    setError(null);
    if (line) {
      const met = await others.check(before, draft, async () => {
        const now = await getQuote({ workspaceId, quoteId: quote.id });
        const saved = now.lines.find((one) => one.id === line.id);
        return saved
          ? {
              form: quoteLineDraft(saved, canReadItems()),
              updatedAt: now.updatedAt,
            }
          : null;
      });
      if (met) {
        setBefore(met.latest);
        setDraft(met.draft);
        setError(met.message);
        return;
      }
    }
    const input = quoteLineInput(draft, before, sees);
    void asked.save(async (acknowledgedWarnings) => {
      const saved = line
        ? await updateLine.mutateAsync({
            lineId: line.id,
            input: {
              ...input,
              readAt: others.readAt(),
              acknowledgedWarnings,
            },
          })
        : await addLines.mutateAsync({ lines: [input], acknowledgedWarnings });
      toast.success(
        line
          ? t("sales:quotes.toast.lineSaved")
          : t("sales:quotes.toast.lineAdded"),
      );
      onOpenChange(false);
      return saved;
    });
  };

  const description = (
    <FormField
      id={id("description")}
      label={t("sales:quotes.lineForm.description")}
    >
      <Input
        id={id("description")}
        value={draft.description}
        maxLength={2_000}
        autoComplete="off"
        required={draft.kind !== "item"}
        placeholder={
          charge ? t("sales:quotes.lineForm.chargeExample") : draft.item?.name
        }
        onChange={(event) => set("description", event.target.value)}
      />
    </FormField>
  );

  return (
    <>
      <FormDialog
        className="sm:max-w-2xl"
        open={open}
        onOpenChange={onOpenChange}
        title={
          line
            ? t("sales:quotes.lineForm.editTitle")
            : t("sales:quotes.lineForm.newTitle")
        }
        submitLabel={
          line
            ? t("sales:quotes.lineForm.save")
            : t("sales:quotes.lineForm.add")
        }
        submitDisabled={!ready}
        pending={others.checking || addLines.isPending || updateLine.isPending}
        error={error}
        onSubmit={() => void submit()}
      >
        <div className="grid gap-4 sm:grid-cols-[12rem_minmax(0,1fr)]">
          <FormField id={id("kind")} label={t("sales:quotes.lineForm.kind")}>
            <OptionSelect
              id={id("kind")}
              value={draft.kind}
              options={[
                ...(canReadItems() || draft.kind === "item"
                  ? [{ value: "item", label: t("sales:quotes.lineForm.item") }]
                  : []),
                { value: "other", label: t("sales:quotes.lineForm.other") },
                { value: "charge", label: t("sales:quotes.lineForm.charge") },
              ]}
              onChange={(value) => value && set("kind", value as LineKind)}
            />
          </FormField>
          {draft.kind === "item" ? (
            <FormField id={id("item")} label={t("sales:quotes.lineForm.item")}>
              <PurchaseItemPicker
                id={id("item")}
                workspaceId={workspaceId}
                value={draft.item}
                className="w-full"
                onChange={(item) =>
                  // Another item: its own name, part number, cost and prices.
                  setDraft((current) => ({
                    ...current,
                    item,
                    description: "",
                    partNumber: before.partNumber,
                    unitCost: before.unitCost,
                    breaks: current.breaks.map((entry) => ({
                      ...entry,
                      unitPrice: null,
                      fromCost: null,
                    })),
                  }))
                }
              />
            </FormField>
          ) : (
            description
          )}
        </div>
        {draft.kind === "item" && description}

        {charge
          ? sees.prices && (
              <FormField
                id={id("price")}
                className="sm:max-w-60"
                label={t("sales:quotes.lines.amount")}
                hint={t("sales:quotes.lineForm.chargeHint")}
              >
                <PriceInput
                  id={id("price")}
                  value={draft.breaks[0]?.unitPrice ?? ""}
                  currency={quote.currency}
                  placeholder="0"
                  onChange={(value) => {
                    const [first] = draft.breaks;
                    if (first) setBreak(first.key, { unitPrice: value });
                  }}
                />
              </FormField>
            )
          : !draft.noQuote && (
              <fieldset className="min-w-0 space-y-2">
                <legend className="font-medium text-sm">
                  {t("sales:quotes.lineForm.quantities")}
                </legend>
                <ul className="space-y-3 sm:space-y-2">
                  {draft.breaks.map((entry, index) => (
                    <BreakFields
                      key={entry.key}
                      first={index === 0}
                      only={draft.breaks.length === 1}
                      workspaceId={workspaceId}
                      quote={quote}
                      itemId={itemId}
                      unitCode={unitCode}
                      decimals={unit?.decimals}
                      value={entry}
                      onChange={(patch) => setBreak(entry.key, patch)}
                      onRemove={() =>
                        set(
                          "breaks",
                          draft.breaks.filter(({ key }) => key !== entry.key),
                        )
                      }
                    />
                  ))}
                </ul>
                {twice && (
                  <p
                    role="alert"
                    className="text-destructive-foreground text-sm"
                  >
                    {t("sales:quotes.lineForm.twice")}
                  </p>
                )}
                {draft.breaks.length < MAX_BREAKS && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => set("breaks", [...draft.breaks, newBreak()])}
                  >
                    <Plus aria-hidden />
                    {t("sales:quotes.lineForm.addQuantity")}
                  </Button>
                )}
                {sees.prices && draft.kind === "item" && (
                  <p className="text-muted-foreground text-xs">
                    {t("sales:quotes.lineForm.priceHint")}
                  </p>
                )}
              </fieldset>
            )}

        {!charge && (
          <div className="space-y-3">
            <div className="flex items-start gap-2">
              <Checkbox
                id={id("no-quote")}
                className="mt-0.5"
                checked={draft.noQuote}
                onCheckedChange={(checked) => set("noQuote", checked === true)}
              />
              <Label htmlFor={id("no-quote")} className="font-normal leading-5">
                {t("sales:quotes.lineForm.noQuote")}
              </Label>
            </div>
            {draft.noQuote && (
              <FormField
                id={id("reason")}
                label={t("sales:quotes.lineForm.reason")}
                hint={t("sales:quotes.lineForm.reasonHint")}
              >
                <OptionSelect
                  id={id("reason")}
                  value={draft.reasonId}
                  noneLabel={t("sales:quotes.noReason")}
                  options={reasons.data ?? []}
                  onChange={(value) => set("reasonId", value)}
                />
              </FormField>
            )}
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          {draft.kind === "other" && (
            <FormField id={id("unit")} label={t("sales:quotes.lineForm.unit")}>
              <OptionSelect
                id={id("unit")}
                value={draft.unitId}
                noneLabel={t("sales:quotes.lineForm.noUnit")}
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
          {!charge && (
            <FormField
              id={id("part")}
              label={t("sales:quotes.lineForm.partNumber")}
            >
              <Input
                id={id("part")}
                value={draft.partNumber}
                maxLength={200}
                autoComplete="off"
                onChange={(event) => set("partNumber", event.target.value)}
              />
            </FormField>
          )}
          <TaxCodeField
            id={id("tax")}
            workspaceId={workspaceId}
            side="sales"
            enabled={open}
            value={draft.taxCodeId}
            onChange={(value) => set("taxCodeId", value)}
          />
          {sees.costs && (
            <FormField
              id={id("cost")}
              label={t("sales:quotes.lineForm.unitCost")}
              hint={
                draft.kind === "item"
                  ? t("sales:quotes.lineForm.unitCostItemHint")
                  : t("sales:quotes.lineForm.unitCostHint")
              }
            >
              <PriceInput
                id={id("cost")}
                value={draft.unitCost}
                currency={quote.currency}
                onChange={(value) => set("unitCost", value)}
              />
            </FormField>
          )}
          <FormField
            id={id("note")}
            className="sm:col-start-1"
            label={t("sales:quotes.lineForm.note")}
            hint={t("sales:quotes.lineForm.noteHint")}
          >
            <Textarea
              id={id("note")}
              rows={2}
              maxLength={2_000}
              value={draft.note}
              onChange={(event) => set("note", event.target.value)}
            />
          </FormField>
          <FormField
            id={id("internal")}
            label={t("sales:quotes.lineForm.internalNote")}
            hint={t("sales:quotes.lineForm.internalNoteHint")}
          >
            <Textarea
              id={id("internal")}
              rows={2}
              maxLength={2_000}
              value={draft.internalNote}
              onChange={(event) => set("internalNote", event.target.value)}
            />
          </FormField>
        </div>
      </FormDialog>
      <PreflightDialog {...asked.dialogProps} describe={describe} />
    </>
  );
}

/** One quantity: its price, discount and days. */
function BreakFields({
  first,
  only,
  workspaceId,
  quote,
  itemId,
  unitCode,
  decimals,
  value,
  onChange,
  onRemove,
}: {
  first: boolean;
  only: boolean;
  workspaceId: string;
  quote: Quote;
  itemId: string | null;
  unitCode: string;
  decimals?: number;
  value: BreakDraft;
  onChange: (patch: Partial<BreakDraft>) => void;
  onRemove: () => void;
}) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const quantity = useDeferredValue(typedDecimal(value.quantity));
  const listed = useCustomerPrice(
    workspaceId,
    {
      customerId: quote.customer.id,
      itemId,
      quantity: isQuantity(quantity) ? quantity : "0",
      currency: quote.currency,
    },
    itemId !== null && !quote.pricesHidden,
  );
  const listPrice =
    itemId && isQuantity(quantity) && listed.data?.unitPrice
      ? formatAmount(
          listed.data.unitPrice,
          quote.currency,
          i18n.resolvedLanguage,
          6,
        )
      : null;
  // On wide screens the rows share the first one's labels.
  const label = cn("font-medium text-xs", !first && "sm:sr-only");
  const remove = t("sales:quotes.lineForm.removeQuantity", {
    quantity: value.quantity,
  });
  return (
    <li
      className={cn(
        "grid grid-cols-2 gap-x-3 gap-y-2 rounded-md border border-border p-3 sm:items-end sm:border-0 sm:p-0",
        quote.pricesHidden
          ? "sm:grid-cols-[10rem_7rem_2.25rem]"
          : "sm:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_5.5rem_5.5rem_2.25rem]",
      )}
    >
      <div className="min-w-0 space-y-1.5">
        <Label htmlFor={`${id}-quantity`} className={label}>
          {t("sales:quotes.lines.quantity")}
        </Label>
        <QuantityInput
          id={`${id}-quantity`}
          value={value.quantity}
          unitCode={unitCode || null}
          decimals={decimals}
          invalid={value.quantity !== "" && !isQuantity(value.quantity)}
          onChange={(next) => onChange({ quantity: next })}
        />
      </div>
      {!quote.pricesHidden && (
        <>
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor={`${id}-price`} className={label}>
              {t("sales:quotes.lines.unitPrice")}
            </Label>
            <PriceInput
              id={`${id}-price`}
              value={value.unitPrice ?? ""}
              currency={quote.currency}
              placeholder={value.fromCost ?? listPrice ?? undefined}
              onChange={(next) => onChange({ unitPrice: next || null })}
            />
          </div>
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor={`${id}-discount`} className={label}>
              {t("sales:quotes.lineForm.discount")}
            </Label>
            <Input
              id={`${id}-discount`}
              inputMode="decimal"
              autoComplete="off"
              maxLength={7}
              placeholder="0"
              value={value.discount}
              onChange={(event) => onChange({ discount: event.target.value })}
            />
          </div>
        </>
      )}
      <div className="min-w-0 space-y-1.5">
        <Label htmlFor={`${id}-days`} className={label}>
          {t("sales:quotes.lineForm.leadTime")}
        </Label>
        <div className="flex items-center gap-1">
          <Input
            id={`${id}-days`}
            inputMode="numeric"
            autoComplete="off"
            maxLength={4}
            value={value.leadTime}
            aria-invalid={readDays(value.leadTime) === undefined || undefined}
            onChange={(event) => onChange({ leadTime: event.target.value })}
          />
          {/* A suggested lead time from Planning's delivery check. */}
          <DeliveryCheckButton
            workspaceId={workspaceId}
            query={itemId && isQuantity(quantity) ? { itemId, quantity } : null}
            onUseLeadDays={(days) => onChange({ leadTime: String(days) })}
          />
        </div>
      </div>
      {/* Said by itself when the lead time typed is shorter than it takes. */}
      <LeadTimeAlert
        workspaceId={workspaceId}
        query={itemId && isQuantity(quantity) ? { itemId, quantity } : null}
        leadDays={readDays(value.leadTime) ?? undefined}
        onUseLeadDays={(days) => onChange({ leadTime: String(days) })}
      />
      {!only && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="text-muted-foreground max-sm:col-span-2 max-sm:w-full"
          aria-label={remove}
          title={remove}
          onClick={onRemove}
        >
          <X aria-hidden />
        </Button>
      )}
    </li>
  );
}

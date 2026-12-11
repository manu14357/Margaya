import { Plus, X } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { QuantityInput } from "@/components/inventory/pickers";
import { isQuantity } from "@/components/inventory/quantity";
import { OptionSelect } from "@/components/maintenance/maintenance-common";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type {
  Quote,
  QuoteLine,
  QuoteLineInput,
  Rfq,
  RfqLine,
  RfqLineInput,
} from "@/fetchers/purchasing/rfqs";
import {
  useQuoteMutations,
  useRfqMutations,
} from "@/hooks/queries/purchasing/use-rfqs";
import { useUnits } from "@/hooks/queries/unit/use-units";
import { typedDecimal } from "@/lib/typed-decimal";
import { unitDisplayName } from "@/lib/workspace-apps";
import { PriceInput } from "./price";
import { type PurchaseItem, PurchaseItemPicker } from "./purchase-item-picker";
import { FormDialog } from "./quote-forms";
import { trimZeros, useQuoteError } from "./quote-ui";
import { FormField, orNull, readDays } from "./supplier-ui";

/** Quantities a supplier prices per line; the API's own limit. */
const MAX_QUANTITIES = 5;

type Target = {
  kind: "item" | "other";
  item: PurchaseItem | null;
  description: string;
  unitId: string | null;
};

/** The line's item as the picker shows it; its code has the revision in it. */
function targetOf(line: RfqLine | QuoteLine | null): Target {
  return {
    kind: line && !line.item ? "other" : "item",
    item: line?.item
      ? {
          id: line.item.id,
          number: line.item.number,
          revision: "",
          name: line.item.name,
          unit: { code: line.unitCode ?? "" } as PurchaseItem["unit"],
        }
      : null,
    description:
      line && line.description !== line.item?.name ? line.description : "",
    unitId: line?.unitId ?? null,
  };
}

const targetReady = (target: Target) =>
  target.kind === "item"
    ? target.item !== null
    : target.description.trim() !== "";

const targetInput = (target: Target) => ({
  itemId: target.kind === "item" ? (target.item?.id ?? null) : null,
  description: orNull(target.description),
  unitId: target.unitId,
});

/** What the line is about: an item from the list, or anything in words. */
function TargetFields({
  workspaceId,
  baseId,
  open,
  target,
  onChange,
}: {
  workspaceId: string;
  baseId: string;
  open: boolean;
  target: Target;
  onChange: (target: Target) => void;
}) {
  const { t } = useTranslation();
  const units = useUnits(open ? workspaceId : undefined);
  return (
    <>
      <ToggleGroup
        variant="outline"
        size="sm"
        aria-label={t("purchasing:quotes.lines.kind")}
        value={[target.kind]}
        onValueChange={(next) => {
          const kind = next[0];
          if (kind === "item" || kind === "other") {
            onChange({ ...target, kind, unitId: null });
          }
        }}
      >
        <ToggleGroupItem value="item">
          {t("purchasing:quotes.lines.item")}
        </ToggleGroupItem>
        <ToggleGroupItem value="other">
          {t("purchasing:quotes.lines.other")}
        </ToggleGroupItem>
      </ToggleGroup>
      {target.kind === "item" && (
        <FormField
          id={`${baseId}-item`}
          label={t("purchasing:quotes.lines.item")}
        >
          <PurchaseItemPicker
            id={`${baseId}-item`}
            workspaceId={workspaceId}
            value={target.item}
            onChange={(item) => onChange({ ...target, item, unitId: null })}
          />
        </FormField>
      )}
      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_13rem]">
        <FormField
          id={`${baseId}-description`}
          label={t("purchasing:quotes.lines.description")}
          hint={
            target.kind === "item"
              ? t("purchasing:quotes.lines.descriptionHint")
              : undefined
          }
        >
          <Input
            id={`${baseId}-description`}
            value={target.description}
            maxLength={2_000}
            autoComplete="off"
            onChange={(event) =>
              onChange({ ...target, description: event.target.value })
            }
          />
        </FormField>
        <FormField
          id={`${baseId}-unit`}
          label={t("purchasing:quotes.lines.unit")}
        >
          <OptionSelect
            id={`${baseId}-unit`}
            value={target.unitId}
            onChange={(unitId) => onChange({ ...target, unitId })}
            noneLabel={
              target.kind === "item"
                ? t("purchasing:quotes.lines.unitOfItem")
                : t("purchasing:quotes.lines.noUnit")
            }
            options={(units.data?.units ?? []).map((unit) => ({
              value: unit.id,
              label: `${unit.code} · ${unitDisplayName(unit, t)}`,
            }))}
          />
        </FormField>
      </div>
    </>
  );
}

/** "Quantity" rows with a stable key each, so removing one keeps focus. */
function useRows<Row extends object>(blank: Row) {
  const next = useRef(0);
  const make = (row: Row) => ({ ...row, key: next.current++ });
  const [rows, setRows] = useState(() => [make(blank)]);
  return {
    rows,
    reset: (values: Row[]) =>
      setRows((values.length > 0 ? values : [blank]).map(make)),
    add: () => setRows((current) => [...current, make(blank)]),
    remove: (key: number) =>
      setRows((current) => current.filter((row) => row.key !== key)),
    change: (key: number, patch: Partial<Row>) =>
      setRows((current) =>
        current.map((row) => (row.key === key ? { ...row, ...patch } : row)),
      ),
  };
}

const allDistinct = (quantities: readonly string[]) =>
  quantities.every((quantity) => isQuantity(quantity)) &&
  new Set(quantities.map((quantity) => Number(quantity))).size ===
    quantities.length;

function SmallLabel({ children }: { children: ReactNode }) {
  return (
    <span className="font-medium text-foreground text-sm">{children}</span>
  );
}

/** A line of a request: what is needed and the quantities to price. */
export function RfqLineDialog({
  workspaceId,
  rfq,
  line,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  rfq: Rfq;
  /** The line to change; a new one without it. */
  line: RfqLine | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const explain = useQuoteError();
  const { saveLine } = useRfqMutations(workspaceId, rfq.id);
  const [target, setTarget] = useState<Target>(() => targetOf(line));
  const [note, setNote] = useState(line?.note ?? "");
  const tiers = useRows({ quantity: "" });
  const [error, setError] = useState<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: refilled when the dialog opens, not when the record refetches under it
  useEffect(() => {
    if (!open) return;
    setTarget(targetOf(line));
    setNote(line?.note ?? "");
    tiers.reset(
      (line?.quantities ?? []).map((quantity) => ({
        quantity: trimZeros(quantity),
      })),
    );
    setError(null);
  }, [open]);

  const submit = () => {
    const quantities = tiers.rows.map((row) => row.quantity);
    if (!allDistinct(quantities)) {
      setError(t("purchasing:quotes.lines.invalidQuantity"));
      return;
    }
    setError(null);
    const input: RfqLineInput = {
      ...targetInput(target),
      quantities,
      note: orNull(note),
    };
    saveLine.mutate(
      { lineId: line?.id ?? null, line: input },
      {
        onSuccess: () => onOpenChange(false),
        onError: (caught) => setError(explain(caught)),
      },
    );
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      className="sm:max-w-xl"
      title={
        line
          ? t("purchasing:quotes.lines.editTitle")
          : t("purchasing:quotes.lines.newTitle")
      }
      submitLabel={t("purchasing:quotes.lines.save")}
      submitDisabled={!targetReady(target)}
      pending={saveLine.isPending}
      error={error}
      onSubmit={submit}
    >
      <TargetFields
        workspaceId={workspaceId}
        baseId={baseId}
        open={open}
        target={target}
        onChange={setTarget}
      />
      <div className="space-y-1.5">
        <SmallLabel>{t("purchasing:quotes.lines.quantities")}</SmallLabel>
        <div className="flex flex-wrap items-center gap-2">
          {tiers.rows.map((row, index) => (
            <div key={row.key} className="flex items-center">
              <QuantityInput
                className="w-28"
                label={t("purchasing:quotes.lines.quantityNumber", {
                  number: index + 1,
                })}
                value={row.quantity}
                onChange={(quantity) => tiers.change(row.key, { quantity })}
              />
              {tiers.rows.length > 1 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t("purchasing:quotes.lines.removeQuantity", {
                    number: index + 1,
                  })}
                  onClick={() => tiers.remove(row.key)}
                >
                  <X aria-hidden />
                </Button>
              )}
            </div>
          ))}
          {tiers.rows.length < MAX_QUANTITIES && (
            <Button type="button" variant="ghost" size="sm" onClick={tiers.add}>
              <Plus aria-hidden />
              {t("purchasing:quotes.lines.addQuantity")}
            </Button>
          )}
        </div>
        <p className="text-muted-foreground text-xs">
          {t("purchasing:quotes.lines.quantitiesHint", {
            count: MAX_QUANTITIES,
          })}
        </p>
      </div>
      <FormField
        id={`${baseId}-note`}
        label={t("purchasing:quotes.lines.note")}
      >
        <Textarea
          id={`${baseId}-note`}
          rows={2}
          maxLength={2_000}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

type Tier = {
  quantity: string;
  unitPrice: string;
  setupPrice: string;
  leadTimeDays: string;
};
const BLANK_TIER: Tier = {
  quantity: "",
  unitPrice: "",
  setupPrice: "",
  leadTimeDays: "",
};

/** A line of a supplier's quote: what it is, and a price per quantity. */
export function QuoteLineDialog({
  workspaceId,
  quote,
  line,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  quote: Quote;
  line: QuoteLine | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const explain = useQuoteError();
  const { saveLine } = useQuoteMutations(workspaceId, quote.id);
  const fixed = line?.fromRequest ?? false;
  const [target, setTarget] = useState<Target>(() => targetOf(line));
  const [partNumber, setPartNumber] = useState("");
  const [factor, setFactor] = useState("");
  const [noBid, setNoBid] = useState(false);
  const [note, setNote] = useState("");
  const tiers = useRows<Tier>(BLANK_TIER);
  const [error, setError] = useState<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: refilled when the dialog opens, not when the record refetches under it
  useEffect(() => {
    if (!open) return;
    setTarget(targetOf(line));
    setPartNumber(line?.supplierPartNumber ?? "");
    const stored = trimZeros(line?.conversionFactor ?? null);
    setFactor(stored === "1" ? "" : stored);
    setNoBid(line?.noBid ?? false);
    setNote(line?.supplierNote ?? "");
    tiers.reset(
      (line?.prices ?? []).map((price) => ({
        quantity: trimZeros(price.quantity),
        unitPrice: trimZeros(price.unitPrice),
        setupPrice: trimZeros(price.setupPrice),
        leadTimeDays: price.leadTimeDays?.toString() ?? "",
      })),
    );
    setError(null);
  }, [open]);

  const submit = () => {
    const quantities = tiers.rows.map((row) => row.quantity);
    if (!allDistinct(quantities)) {
      setError(t("purchasing:quotes.lines.invalidQuantity"));
      return;
    }
    const prices: QuoteLineInput["prices"] = [];
    for (const row of tiers.rows) {
      const unitPrice = typedDecimal(row.unitPrice);
      const setupPrice = typedDecimal(row.setupPrice);
      const leadTimeDays = readDays(row.leadTimeDays);
      if (
        (unitPrice && !isQuantity(unitPrice, true)) ||
        (setupPrice && !isQuantity(setupPrice, true)) ||
        leadTimeDays === undefined
      ) {
        setError(t("purchasing:quotes.lines.invalidPrice"));
        return;
      }
      prices.push({
        quantity: row.quantity,
        unitPrice: unitPrice || null,
        setupPrice: unitPrice ? setupPrice || null : null,
        leadTimeDays: unitPrice ? leadTimeDays : null,
      });
    }
    setError(null);
    const input: QuoteLineInput = {
      ...targetInput(target),
      conversionFactor: typedDecimal(factor) || null,
      supplierPartNumber: orNull(partNumber),
      noBid,
      supplierNote: orNull(note),
      prices,
    };
    saveLine.mutate(
      { lineId: line?.id ?? null, line: input },
      {
        onSuccess: () => onOpenChange(false),
        onError: (caught) => setError(explain(caught)),
      },
    );
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      className="sm:max-w-2xl"
      title={
        line
          ? t("purchasing:quotes.lines.editTitle")
          : t("purchasing:quotes.lines.newTitle")
      }
      description={fixed ? t("purchasing:quotes.lines.fromRequest") : undefined}
      submitLabel={t("purchasing:quotes.lines.save")}
      submitDisabled={!fixed && !targetReady(target)}
      pending={saveLine.isPending}
      error={error}
      onSubmit={submit}
    >
      {fixed && line ? (
        <p className="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm">
          {line.item && (
            <span className="me-2 font-mono text-muted-foreground text-xs">
              {line.item.number}
            </span>
          )}
          {line.description}
        </p>
      ) : (
        <TargetFields
          workspaceId={workspaceId}
          baseId={baseId}
          open={open}
          target={target}
          onChange={setTarget}
        />
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          id={`${baseId}-part`}
          label={t("purchasing:quotes.lines.partNumber")}
        >
          <Input
            id={`${baseId}-part`}
            value={partNumber}
            maxLength={200}
            autoComplete="off"
            onChange={(event) => setPartNumber(event.target.value)}
          />
        </FormField>
        {!fixed && target.kind === "item" && (
          <FormField
            id={`${baseId}-factor`}
            label={t("purchasing:quotes.lines.factor")}
            hint={t("purchasing:quotes.lines.factorHint")}
          >
            <QuantityInput
              id={`${baseId}-factor`}
              value={factor}
              onChange={setFactor}
            />
          </FormField>
        )}
      </div>
      {(fixed || line?.noBid) && (
        <label
          htmlFor={`${baseId}-nobid`}
          className="flex w-fit items-center gap-2 text-sm"
        >
          <Checkbox
            id={`${baseId}-nobid`}
            checked={noBid}
            onCheckedChange={(checked) => setNoBid(checked === true)}
          />
          {t("purchasing:quotes.lines.noBid")}
        </label>
      )}
      {!noBid && (
        <div className="space-y-2">
          <SmallLabel>{t("purchasing:quotes.lines.prices")}</SmallLabel>
          <ul className="flex flex-col gap-3">
            {tiers.rows.map((row, index) => (
              <TierFields
                key={row.key}
                tier={row}
                number={index + 1}
                currency={quote.currency}
                fixed={fixed}
                onChange={(patch) => tiers.change(row.key, patch)}
                onRemove={
                  !fixed && tiers.rows.length > 1
                    ? () => tiers.remove(row.key)
                    : undefined
                }
              />
            ))}
          </ul>
          {!fixed && tiers.rows.length < MAX_QUANTITIES && (
            <Button type="button" variant="ghost" size="sm" onClick={tiers.add}>
              <Plus aria-hidden />
              {t("purchasing:quotes.lines.addQuantity")}
            </Button>
          )}
        </div>
      )}
      <FormField
        id={`${baseId}-note`}
        label={t("purchasing:quotes.lines.supplierNote")}
      >
        <Textarea
          id={`${baseId}-note`}
          rows={2}
          maxLength={2_000}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

/** Quantity, unit price, setup and days: one row wide, two on phones. */
function TierFields({
  tier,
  number,
  currency,
  fixed,
  onChange,
  onRemove,
}: {
  tier: Tier;
  number: number;
  currency: string;
  fixed: boolean;
  onChange: (patch: Partial<Tier>) => void;
  onRemove?: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <li className="flex items-end gap-1">
      <div className="grid min-w-0 flex-1 grid-cols-2 items-end gap-2 sm:grid-cols-[6rem_minmax(0,1fr)_minmax(0,1fr)_7.5rem]">
        <FormField
          id={`${id}-quantity`}
          label={t("purchasing:quotes.lines.quantity")}
        >
          <QuantityInput
            id={`${id}-quantity`}
            value={tier.quantity}
            disabled={fixed}
            onChange={(quantity) => onChange({ quantity })}
          />
        </FormField>
        <FormField
          id={`${id}-unit`}
          label={t("purchasing:quotes.lines.unitPrice")}
        >
          <PriceInput
            id={`${id}-unit`}
            value={tier.unitPrice}
            currency={currency}
            onChange={(unitPrice) => onChange({ unitPrice })}
          />
        </FormField>
        <FormField
          id={`${id}-setup`}
          label={t("purchasing:quotes.lines.setupPrice")}
        >
          <PriceInput
            id={`${id}-setup`}
            value={tier.setupPrice}
            currency={currency}
            onChange={(setupPrice) => onChange({ setupPrice })}
          />
        </FormField>
        <FormField
          id={`${id}-days`}
          label={t("purchasing:quotes.lines.leadTimeShort")}
        >
          <Input
            id={`${id}-days`}
            inputMode="numeric"
            maxLength={4}
            value={tier.leadTimeDays}
            onChange={(event) => onChange({ leadTimeDays: event.target.value })}
          />
        </FormField>
      </div>
      {onRemove && (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={t("purchasing:quotes.lines.removeQuantity", { number })}
          onClick={onRemove}
        >
          <X aria-hidden />
        </Button>
      )}
    </li>
  );
}

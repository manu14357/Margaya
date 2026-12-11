import { compareDecimal } from "@margaya/apps";
import { Plus, X } from "lucide-react";
import {
  useDeferredValue,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import type { ItemLots } from "@/fetchers/lot/settings";
import { useItemLots } from "@/hooks/queries/lot/use-lot-settings";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { formatDay } from "@/lib/maintenance/datetime";
import { FormField } from "../inventory/document-fields";
import {
  type FieldProps,
  QuantityInput,
  SearchSelect,
  stateOf,
} from "../inventory/pickers";
import { isQuantity, useFormatQuantity } from "../inventory/quantity";
import { OptionSelect } from "../maintenance/maintenance-common";
import {
  type LotLine,
  lotsLeft,
  mergePlaces,
  suggestLots,
  sumLots,
} from "./lot-lines";

export type { LotLine } from "./lot-lines";
export { lotInputs, lotsComplete } from "./lot-lines";

// Which batches or serial numbers a quantity is. Used wherever stock comes
// in, goes out or moves. The fields hold plain data (LotLine); `lotInputs`
// turns it into what the API takes.

/** The most serial numbers one line takes. */
const MAX_SERIALS = 1_000;

type LotChoice = ReturnType<typeof mergePlaces>[number];

/** One lot that exists: searched by its number, first expiry first. */
export function LotPicker({
  workspaceId,
  itemId,
  siteId,
  binId,
  value,
  onChange,
  inStock = false,
  excludeIds = [],
  serial = false,
  ...field
}: FieldProps & {
  workspaceId: string;
  itemId: string;
  siteId?: string | null;
  /** "none": at the site in no location. */
  binId?: string | null;
  value: string | null;
  onChange: (lotId: string | null, lot: LotChoice | null) => void;
  /** Only lots with stock there. */
  inStock?: boolean;
  excludeIds?: readonly string[];
  serial?: boolean;
}) {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const q = useDeferredValue(search.trim());
  const list = useItemLots(
    workspaceId,
    itemId,
    {
      ...(siteId ? { siteId } : {}),
      ...(binId ? { binId } : {}),
      ...(q ? { q } : {}),
      scope: inStock ? "in_stock" : "all",
      limit: "100",
    },
    open,
  );
  const options = mergePlaces(list.data?.lots ?? []);
  const inList = options.find((lot) => lot.id === value);
  const chosen = useItemLots(
    workspaceId,
    itemId,
    { ids: value ?? "", scope: "all" },
    Boolean(value && !inList),
  );
  return (
    <SearchSelect<LotChoice>
      {...field}
      value={value}
      chosen={
        inList ??
        mergePlaces(chosen.data?.lots ?? []).find((lot) => lot.id === value) ??
        null
      }
      options={options.filter(
        (lot) => lot.id === value || !excludeIds.includes(lot.id),
      )}
      state={stateOf(list)}
      onOpenChange={setOpen}
      search={search}
      onSearchChange={setSearch}
      onSelect={(lot) => onChange(lot?.id ?? null, lot)}
      text={(lot) => lot.number}
      placeholder={
        serial ? t("lots:fields.pickSerial") : t("lots:fields.pickBatch")
      }
      searchLabel={t("lots:fields.search")}
      emptyText={q ? t("lots:fields.noMatch") : t("lots:fields.empty")}
      row={(lot) => (
        <span className="flex min-w-0 items-center gap-2">
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate font-mono text-[13px]">{lot.number}</span>
            <LotFacts lot={lot} />
          </span>
          {lot.onHand !== null && !serial && (
            <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
              {format(lot.onHand, list.data?.unit.code)}
            </span>
          )}
        </span>
      )}
    />
  );
}

function useExpiryText() {
  const { t, i18n } = useTranslation();
  return (expiresOn: string, expired: boolean) => {
    const date = formatDay(expiresOn, i18n.language);
    return expired
      ? t("lots:fields.expired", { date })
      : t("lots:fields.expires", { date });
  };
}

function LotFacts({ lot }: { lot: LotChoice }) {
  const { t } = useTranslation();
  const expiry = useExpiryText();
  const facts = [
    lot.status === "on_hold"
      ? t("lots:list.status.on_hold")
      : lot.status === "rejected"
        ? t("lots:list.status.rejected")
        : null,
    lot.expiresOn ? expiry(lot.expiresOn, lot.expired) : null,
    lot.places.join(", "),
  ].filter(Boolean);
  if (facts.length === 0) return null;
  return (
    <span className="truncate text-[11px] text-muted-foreground">
      {facts.join(" · ")}
    </span>
  );
}

type LinesProps = {
  workspaceId: string;
  itemId: string;
  siteId: string | null;
  /**
   * The one location the stock leaves; "none" for stock at the site in no
   * location. Null or left out: anywhere at the site.
   */
  binId?: string | null;
  direction: "in" | "out";
  /** In the item's own unit. */
  quantity: string;
  value: LotLine[];
  onChange: (lines: LotLine[]) => void;
  disabled?: boolean;
  /** The stock stays in the workspace, so an expired lot needs no reason. */
  moving?: boolean;
};

/**
 * Names the batches or serial numbers of a quantity. Going out it fills
 * itself, first expiry first, until someone changes it. Coming in, a number
 * left empty takes the next one. Shows nothing for an item without lots.
 */
export function LotLinesField(props: LinesProps) {
  const { workspaceId, itemId, siteId, binId, direction } = props;
  const { t } = useTranslation();
  const leaving = direction === "out";
  const on = useWorkspaceApps(workspaceId).isEnabled("lots");
  const lots = useItemLots(
    workspaceId,
    itemId,
    {
      ...(siteId ? { siteId } : {}),
      ...(leaving && binId ? { binId } : {}),
      scope: "in_stock",
      // Coming in only needs what the item asks for.
      limit: leaving ? "500" : "1",
    },
    on,
  );
  if (!on) return null;
  if (lots.isError) {
    return (
      <p role="alert" className="text-destructive-foreground text-sm">
        {t("lots:fields.loadError")}
      </p>
    );
  }
  const { data } = lots;
  if (!data || (data.tracking !== "batch" && data.tracking !== "serial")) {
    return null;
  }
  const serial = data.tracking === "serial";
  if (leaving) {
    return (
      <LeavingLots
        key={`${itemId}|${siteId}|${binId ?? ""}`}
        {...props}
        data={data}
        serial={serial}
        fresh={!lots.isPlaceholderData}
      />
    );
  }
  return serial ? (
    <ArrivingSerials key={itemId} {...props} data={data} />
  ) : (
    <ArrivingBatches key={itemId} {...props} data={data} />
  );
}

function LotBox({
  serial,
  missing,
  unit,
  action,
  children,
}: {
  serial: boolean;
  /** Quantity minus what is named; null while there is no quantity. */
  missing: string | null;
  unit: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  const off = missing === null ? 0 : compareDecimal(missing, "0");
  const title = serial ? t("lots:fields.serials") : t("lots:fields.batches");
  return (
    <fieldset className="min-w-0 space-y-2.5 rounded-md border border-border p-3">
      <legend className="sr-only">{title}</legend>
      <div className="flex min-h-6 flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <span aria-hidden className="font-medium text-sm">
          {title}
        </span>
        <span className="flex items-center gap-2">
          {off !== 0 && missing !== null && (
            <span
              role="status"
              className="text-warning-foreground text-xs tabular-nums"
            >
              {off > 0
                ? t("lots:fields.missing", { quantity: format(missing, unit) })
                : t("lots:fields.tooMany", {
                    quantity: format(missing.replace("-", ""), unit),
                  })}
            </span>
          )}
          {action}
        </span>
      </div>
      {children}
    </fieldset>
  );
}

const missingOf = (quantity: string, lines: readonly LotLine[]) =>
  isQuantity(quantity) ? lotsLeft(quantity, lines) : null;

const sameLines = (a: readonly LotLine[], b: readonly LotLine[]) =>
  JSON.stringify(a) === JSON.stringify(b);

function LeavingLots({
  workspaceId,
  itemId,
  siteId,
  binId,
  quantity,
  value,
  onChange,
  disabled,
  moving,
  data,
  serial,
  fresh,
}: LinesProps & { data: ItemLots; serial: boolean; fresh: boolean }) {
  const { t } = useTranslation();
  const expiry = useExpiryText();
  // What came with the form counts as chosen by a person.
  const chosen = useRef(value.length > 0);
  const suggestion = useMemo(
    () => suggestLots(data.lots, quantity),
    [data.lots, quantity],
  );
  useEffect(() => {
    if (!fresh || disabled || chosen.current) return;
    if (!sameLines(value, suggestion)) onChange(suggestion);
  }, [fresh, disabled, value, suggestion, onChange]);
  const change = (lines: LotLine[]) => {
    chosen.current = true;
    onChange(lines);
  };
  const patch = (index: number, next: Partial<LotLine>) =>
    change(
      value.map((line, at) => (at === index ? { ...line, ...next } : line)),
    );
  const remove = (index: number) =>
    change(value.filter((_, at) => at !== index));
  const missing = missingOf(quantity, value);
  const left = missing !== null && compareDecimal(missing, "0") > 0;
  const add = (lotId: string | null, lot: LotChoice | null) => {
    if (!lotId || !lot) return;
    const rest = left && missing ? missing : "";
    const short =
      rest && lot.onHand !== null && compareDecimal(lot.onHand, rest) < 0;
    change([
      ...value,
      {
        lotId,
        number: lot.number,
        quantity: serial ? "1" : short ? (lot.onHand ?? "") : rest,
      },
    ]);
  };
  const picker = {
    workspaceId,
    itemId,
    siteId,
    binId,
    serial,
    inStock: true,
    disabled,
  };
  const ids = value.flatMap((line) => line.lotId ?? []);
  const byId = new Map(data.lots.map((lot) => [lot.id, lot]));
  const isExpired = (line: LotLine) =>
    Boolean(line.lotId && byId.get(line.lotId)?.expired);
  return (
    <LotBox
      serial={serial}
      missing={missing}
      unit={data.unit.code}
      action={
        !disabled &&
        suggestion.length > 0 &&
        !sameLines(value, suggestion) && (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => change(suggestion)}
          >
            {t("lots:fields.suggest")}
          </Button>
        )
      }
    >
      {serial && value.length > 0 && (
        <ul className="flex max-h-40 flex-wrap gap-1.5 overflow-y-auto">
          {value.map((line, index) => (
            <NumberChip
              key={line.lotId ?? index}
              number={line.number ?? ""}
              disabled={disabled}
              onRemove={() => remove(index)}
            />
          ))}
        </ul>
      )}
      {!serial && value.length > 0 && (
        <ul className="space-y-2">
          {value.map((line, index) => {
            const lot = line.lotId ? byId.get(line.lotId) : undefined;
            return (
              <li key={line.lotId ?? `new-${index}`} className="space-y-1.5">
                <div className="flex min-w-0 gap-2">
                  <LotPicker
                    {...picker}
                    className="min-w-0 flex-1"
                    label={t("lots:fields.batch")}
                    value={line.lotId ?? null}
                    excludeIds={ids}
                    onChange={(lotId, next) =>
                      patch(index, { lotId, number: next?.number })
                    }
                  />
                  <QuantityInput
                    className="w-28 shrink-0 sm:w-32"
                    value={line.quantity}
                    onChange={(next) => patch(index, { quantity: next })}
                    unitCode={data.unit.code}
                    decimals={data.unit.decimals}
                    label={t("lots:fields.quantityOf", {
                      number: line.number ?? "",
                    })}
                    disabled={disabled}
                  />
                  <RemoveButton
                    number={line.number ?? ""}
                    disabled={disabled}
                    onClick={() => remove(index)}
                  />
                </div>
                {lot?.expiresOn && (lot.expired || lot.nearExpiry) && (
                  <p className="text-warning-foreground text-xs">
                    {expiry(lot.expiresOn, lot.expired)}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {!moving &&
        data.expiredPolicy === "block_with_reason" &&
        value.some(isExpired) && (
          <ExpiredReason
            value={value.find((line) => line.overrideReason)?.overrideReason}
            disabled={disabled}
            onChange={(overrideReason) =>
              change(
                value.map((line) =>
                  isExpired(line) ? { ...line, overrideReason } : line,
                ),
              )
            }
          />
        )}
      {(left || value.length === 0) && (
        <LotPicker
          {...picker}
          label={
            serial ? t("lots:fields.addSerial") : t("lots:fields.addBatch")
          }
          value={null}
          excludeIds={ids}
          onChange={add}
        />
      )}
    </LotBox>
  );
}

function ExpiredReason({
  value,
  onChange,
  disabled,
}: {
  value: string | undefined;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <FormField id={id} label={t("lots:fields.overrideReason")}>
      <Input
        id={id}
        value={value ?? ""}
        maxLength={1000}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      />
    </FormField>
  );
}

function RemoveButton({
  number,
  onClick,
  disabled,
}: {
  number: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const label = number
    ? t("lots:fields.remove", { number })
    : t("lots:fields.removeEmpty");
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="shrink-0"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
    >
      <X aria-hidden />
    </Button>
  );
}

function NumberChip({
  number,
  onRemove,
  disabled,
}: {
  number: string;
  onRemove: () => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <li className="min-w-0">
      <Badge variant="secondary" className="max-w-full gap-1 pe-0.5 font-mono">
        <span className="truncate">{number}</span>
        <button
          type="button"
          disabled={disabled}
          aria-label={t("lots:fields.remove", { number })}
          onClick={onRemove}
          className="grid size-5 shrink-0 place-items-center rounded-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 pointer-coarse:size-8"
        >
          <X aria-hidden className="size-3" />
        </button>
      </Badge>
    </li>
  );
}

type ArrivingProps = LinesProps & { data: ItemLots };

function ArrivingBatches({
  workspaceId,
  itemId,
  quantity,
  value,
  onChange,
  disabled,
  data,
}: ArrivingProps) {
  const { t } = useTranslation();
  // One batch takes the whole quantity until someone splits it.
  const split = useRef(value.length > 1);
  useEffect(() => {
    if (disabled || split.current) return;
    const [first] = value;
    if (value.length !== 1 || first?.quantity !== quantity) {
      onChange([{ ...first, quantity }]);
    }
  }, [disabled, value, quantity, onChange]);
  const patch = (index: number, next: Partial<LotLine>) =>
    onChange(
      value.map((line, at) => (at === index ? { ...line, ...next } : line)),
    );
  const remove = (index: number) => {
    const rest = value.filter((_, at) => at !== index);
    split.current = rest.length > 1;
    onChange(rest);
  };
  const several = value.length > 1;
  const missing = missingOf(quantity, value);
  const left = missing !== null && compareDecimal(missing, "0") > 0;
  return (
    <LotBox serial={false} missing={missing} unit={data.unit.code}>
      <ul className="space-y-3">
        {value.map((line, index) => (
          <ArrivingBatch
            // biome-ignore lint/suspicious/noArrayIndexKey: a row has no identity of its own
            key={index}
            workspaceId={workspaceId}
            itemId={itemId}
            data={data}
            line={line}
            disabled={disabled}
            onChange={(next) => patch(index, next)}
            onQuantityChange={
              several ? (next) => patch(index, { quantity: next }) : undefined
            }
            onRemove={several ? () => remove(index) : undefined}
          />
        ))}
      </ul>
      {!disabled && isQuantity(quantity) && (
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="-ms-2"
          onClick={() => {
            split.current = true;
            onChange([...value, { quantity: left && missing ? missing : "" }]);
          }}
        >
          <Plus aria-hidden />
          {t("lots:fields.anotherBatch")}
        </Button>
      )}
    </LotBox>
  );
}

function ArrivingBatch({
  workspaceId,
  itemId,
  data,
  line,
  disabled,
  onChange,
  onQuantityChange,
  onRemove,
}: {
  workspaceId: string;
  itemId: string;
  data: ItemLots;
  line: LotLine;
  disabled?: boolean;
  onChange: (next: Partial<LotLine>) => void;
  /** Only when the quantity is split. */
  onQuantityChange?: (quantity: string) => void;
  onRemove?: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const number = line.number ?? "";
  const typed = useDeferredValue(number.trim());
  const found = useItemLots(
    workspaceId,
    itemId,
    { q: typed, scope: "all", limit: "50" },
    Boolean(typed) && !line.lotId,
  );
  const known =
    Boolean(line.lotId) ||
    (typed !== "" &&
      typed === number.trim() &&
      (found.data?.lots ?? []).some(
        (lot) => lot.number.toLowerCase() === typed.toLowerCase(),
      ));
  return (
    <li className="space-y-2">
      <div className="flex min-w-0 items-end gap-2">
        <FormField
          id={`${id}-number`}
          className="flex-1"
          label={t("lots:fields.number")}
        >
          <Input
            id={`${id}-number`}
            value={number}
            maxLength={100}
            autoComplete="off"
            spellCheck={false}
            disabled={disabled}
            placeholder={t("lots:fields.nextNumber")}
            onChange={(event) =>
              onChange({ lotId: null, number: event.target.value })
            }
          />
        </FormField>
        {onQuantityChange && (
          <QuantityInput
            className="w-28 shrink-0 sm:w-32"
            value={line.quantity}
            onChange={onQuantityChange}
            unitCode={data.unit.code}
            decimals={data.unit.decimals}
            label={t("lots:fields.quantityOf", { number })}
            disabled={disabled}
          />
        )}
        {onRemove && (
          <RemoveButton
            number={number}
            disabled={disabled}
            onClick={onRemove}
          />
        )}
      </div>
      {known ? (
        <p className="text-muted-foreground text-xs">
          {t("lots:fields.known")}
        </p>
      ) : (
        <NewLotDetails
          data={data}
          line={line}
          disabled={disabled}
          onChange={onChange}
        />
      )}
    </li>
  );
}

/** What is written on new lots: only what the item asks for shows at once. */
function NewLotDetails({
  data,
  line,
  onChange,
  disabled,
}: {
  data: ItemLots;
  line: LotLine;
  onChange: (next: Partial<LotLine>) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [open, setOpen] = useState(
    Boolean(line.manufacturedOn || line.supplierLot),
  );
  const asksExpiry = data.shelfLifeMode === "on_receipt";
  const required = data.properties.filter((property) => property.required);
  const optional = data.properties.filter((property) => !property.required);
  const day = (key: "expiresOn" | "manufacturedOn", label: string) => (
    <FormField id={`${id}-${key}`} label={label}>
      <Input
        id={`${id}-${key}`}
        type="date"
        value={line[key] ?? ""}
        disabled={disabled}
        onChange={(event) => onChange({ [key]: event.target.value || null })}
      />
    </FormField>
  );
  const property = (entry: ItemLots["properties"][number]) => (
    <PropertyField
      key={entry.id}
      property={entry}
      value={line.properties?.[entry.id]}
      disabled={disabled}
      onChange={(next) => {
        const { [entry.id]: _, ...rest } = line.properties ?? {};
        onChange({
          properties: next === undefined ? rest : { ...rest, [entry.id]: next },
        });
      }}
    />
  );
  return (
    <>
      {(asksExpiry || required.length > 0 || open) && (
        <div className="grid gap-3 sm:grid-cols-2">
          {asksExpiry && day("expiresOn", t("lots:fields.expiresOn"))}
          {required.map(property)}
          {open && (
            <>
              {!asksExpiry && day("expiresOn", t("lots:fields.expiresOn"))}
              {day("manufacturedOn", t("lots:fields.madeOn"))}
              <FormField
                id={`${id}-supplier`}
                label={t("lots:fields.supplierLot")}
              >
                <Input
                  id={`${id}-supplier`}
                  value={line.supplierLot ?? ""}
                  maxLength={200}
                  disabled={disabled}
                  onChange={(event) =>
                    onChange({ supplierLot: event.target.value })
                  }
                />
              </FormField>
              {optional.map(property)}
            </>
          )}
        </div>
      )}
      {!open && (
        <Button
          type="button"
          variant="link"
          size="xs"
          className="px-0"
          disabled={disabled}
          onClick={() => setOpen(true)}
        >
          {t("lots:fields.moreDetails")}
        </Button>
      )}
    </>
  );
}

/** One property of a lot, in the kind of field its type needs. */
export function PropertyField({
  property,
  value,
  onChange,
  disabled,
}: {
  property: ItemLots["properties"][number];
  value: string | number | boolean | undefined;
  /** Undefined clears it. */
  onChange: (value: string | number | boolean | undefined) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const id = useId();
  // Typed text stays as typed: "1." is not a number yet.
  const [text, setText] = useState(value === undefined ? "" : String(value));
  const label = property.required
    ? property.label
    : t("lots:fields.optional", { label: property.label });
  let control: React.ReactNode;
  if (property.type === "select" || property.type === "boolean") {
    const yesNo = property.type === "boolean";
    control = (
      <OptionSelect
        id={id}
        disabled={disabled}
        value={value === undefined ? null : String(value)}
        noneLabel={t("lots:fields.choose")}
        options={
          yesNo
            ? [
                { value: "true", label: t("lots:fields.yes") },
                { value: "false", label: t("lots:fields.no") },
              ]
            : property.options.map((option) => ({
                value: option,
                label: option,
              }))
        }
        onChange={(next) =>
          onChange(next === null ? undefined : yesNo ? next === "true" : next)
        }
      />
    );
  } else if (property.type === "number") {
    control = (
      <Input
        id={id}
        inputMode="decimal"
        autoComplete="off"
        disabled={disabled}
        value={text}
        onChange={(event) => {
          const next = event.target.value.replace(",", ".").trim();
          if (!/^-?\d*\.?\d*$/.test(next)) return;
          setText(next);
          onChange(/\d/.test(next) ? Number(next) : undefined);
        }}
      />
    );
  } else {
    control = (
      <Input
        id={id}
        type={property.type === "date" ? "date" : "text"}
        maxLength={500}
        disabled={disabled}
        value={typeof value === "string" ? value : ""}
        onChange={(event) => onChange(event.target.value || undefined)}
      />
    );
  }
  return (
    <FormField id={id} label={label}>
      {control}
    </FormField>
  );
}

const hasNumber = (line: LotLine) => Boolean(line.lotId || line.number?.trim());

/** `numbers`, then lines without a number up to `count`, all alike. */
function serialLines(
  numbers: readonly LotLine[],
  details: Omit<LotLine, "number" | "lotId" | "quantity">,
  count: number,
): LotLine[] {
  return [
    ...numbers.map((line) => ({ ...line, ...details, quantity: "1" })),
    ...Array.from({ length: Math.max(0, count - numbers.length) }, () => ({
      ...details,
      quantity: "1",
    })),
  ];
}

function ArrivingSerials({
  quantity,
  value,
  onChange,
  disabled,
  data,
}: ArrivingProps) {
  const { t } = useTranslation();
  const id = useId();
  const [text, setText] = useState("");
  const wanted = isQuantity(quantity)
    ? Math.min(Math.trunc(Number(quantity)), MAX_SERIALS)
    : 0;
  const named = value.filter(hasNumber);
  const blanks = value.length - named.length;
  const shared: LotLine = value[0] ?? { quantity: "1" };
  const { lotId: _, number: __, quantity: ___, ...details } = shared;
  const fill = (numbers: readonly LotLine[]) =>
    onChange(serialLines(numbers, details, wanted));
  const outOfStep = blanks !== Math.max(0, wanted - named.length);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when the count no longer fits
  useEffect(() => {
    if (outOfStep && !disabled) fill(named);
  }, [outOfStep, disabled, wanted]);
  const add = () => {
    const taken = new Set(named.map((line) => line.number?.toLowerCase()));
    const numbers: LotLine[] = [];
    for (const part of text.split(/[\n,;\t]+/)) {
      const number = part.trim();
      if (!number || taken.has(number.toLowerCase())) continue;
      taken.add(number.toLowerCase());
      numbers.push({ number, quantity: "1" });
    }
    setText("");
    if (numbers.length > 0) fill([...named, ...numbers]);
  };
  return (
    <LotBox
      serial
      missing={wanted > 0 ? lotsLeft(String(wanted), value) : null}
      unit={data.unit.code}
    >
      <FormField
        id={id}
        label={t("lots:fields.addNumbers")}
        hint={
          blanks > 0 ? t("lots:fields.automatic", { count: blanks }) : undefined
        }
      >
        <div className="flex gap-2">
          <Input
            id={id}
            className="min-w-0 flex-1"
            value={text}
            autoComplete="off"
            spellCheck={false}
            disabled={disabled}
            placeholder={t("lots:fields.serialPlaceholder")}
            onChange={(event) => setText(event.target.value)}
            onPaste={(event) => {
              // One number per line, as copied from a sheet.
              const pasted = event.clipboardData.getData("text").trim();
              if (!/[\n\t]/.test(pasted)) return;
              event.preventDefault();
              setText(pasted.replace(/[\n\r\t]+/g, ", "));
            }}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              event.preventDefault();
              add();
            }}
          />
          <Button
            type="button"
            variant="outline"
            disabled={disabled || !text.trim()}
            onClick={add}
          >
            {t("lots:fields.add")}
          </Button>
        </div>
      </FormField>
      {named.length > 0 && (
        <ul className="flex max-h-40 flex-wrap gap-1.5 overflow-y-auto">
          {named.map((line) => (
            <NumberChip
              key={line.lotId ?? line.number}
              number={line.number ?? ""}
              disabled={disabled}
              onRemove={() => fill(named.filter((other) => other !== line))}
            />
          ))}
        </ul>
      )}
      <NewLotDetails
        data={data}
        line={shared}
        disabled={disabled}
        onChange={(next) =>
          onChange(value.map((line) => ({ ...line, ...next })))
        }
      />
    </LotBox>
  );
}

export type KnownLot = { lotId: string; number: string; left: string };

/** Lots a line moved before: how much of each arrives or goes on now. */
export function KnownLotsField({
  lots,
  unit,
  serial,
  quantity,
  value,
  onChange,
  disabled,
}: {
  lots: readonly KnownLot[];
  unit: { code: string; decimals: number };
  serial: boolean;
  quantity: string;
  value: LotLine[];
  onChange: (lines: LotLine[]) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  if (!needsKnownLots(lots, quantity)) return null;
  const set = (lot: KnownLot, next: string) =>
    onChange([
      ...value.filter((line) => line.lotId !== lot.lotId),
      ...(next
        ? [{ lotId: lot.lotId, number: lot.number, quantity: next }]
        : []),
    ]);
  return (
    <LotBox
      serial={serial}
      missing={missingOf(quantity, value)}
      unit={unit.code}
    >
      <ul className="max-h-64 space-y-2 overflow-y-auto">
        {lots.map((lot) => {
          const line = value.find((entry) => entry.lotId === lot.lotId);
          return (
            <li key={lot.lotId} className="flex min-w-0 items-center gap-2">
              {serial ? (
                // biome-ignore lint/a11y/noLabelWithoutControl: the checkbox is inside
                <label className="flex min-h-8 min-w-0 flex-1 items-center gap-2 font-mono text-sm pointer-coarse:min-h-11">
                  <Checkbox
                    checked={Boolean(line)}
                    disabled={disabled}
                    onCheckedChange={(checked) => set(lot, checked ? "1" : "")}
                  />
                  <span className="truncate">{lot.number}</span>
                </label>
              ) : (
                <>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-mono text-sm">
                      {lot.number}
                    </span>
                    <span className="block text-muted-foreground text-xs tabular-nums">
                      {t("lots:fields.left", {
                        quantity: format(lot.left, unit.code),
                      })}
                    </span>
                  </span>
                  <QuantityInput
                    className="w-32 shrink-0"
                    value={line?.quantity ?? ""}
                    onChange={(next) => set(lot, next)}
                    unitCode={unit.code}
                    decimals={unit.decimals}
                    label={t("lots:fields.quantityOf", { number: lot.number })}
                    disabled={disabled}
                  />
                </>
              )}
            </li>
          );
        })}
      </ul>
    </LotBox>
  );
}

/** Only a part of several lots has to be named; the server knows the rest. */
function needsKnownLots(lots: readonly KnownLot[], quantity: string): boolean {
  return (
    lots.length > 1 &&
    isQuantity(quantity) &&
    compareDecimal(
      quantity,
      sumLots(lots.map((lot) => ({ quantity: lot.left }))),
    ) !== 0
  );
}

/** The `lots` of a step on known lots, and whether they say enough. */
export function knownLotInputs(
  lots: readonly KnownLot[],
  quantity: string,
  value: readonly LotLine[],
): { ready: boolean; lots?: { lotId: string; quantity: string }[] } {
  if (!needsKnownLots(lots, quantity)) return { ready: true };
  return {
    ready: compareDecimal(quantity, sumLots(value)) === 0,
    lots: value.flatMap(({ lotId, quantity: part }) =>
      lotId && isQuantity(part) ? [{ lotId, quantity: part }] : [],
    ),
  };
}

import { ChevronsUpDown } from "lucide-react";
import { type ReactNode, useDeferredValue, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxTrigger,
} from "@/components/ui/combobox";
import { Input } from "@/components/ui/input";
import { selectTriggerVariants } from "@/components/ui/select";
import type {
  StockBinOption,
  StockItemOption,
} from "@/fetchers/inventory/stock";
import {
  useStockBinOption,
  useStockBinOptions,
  useStockItemOption,
  useStockItemOptions,
} from "@/hooks/queries/inventory/use-stock-options";
import { useSites } from "@/hooks/queries/site/use-sites";
import { cn } from "@/lib/cn";
import { useFormatQuantity } from "./quantity";

// The Inventory app's form fields: pick an item, a stock location or a site,
// and type a quantity. They hold ids and decimal text, so a form stays plain
// data; the picker looks its own label up.

export type FieldProps = {
  id?: string;
  disabled?: boolean;
  invalid?: boolean;
  className?: string;
  size?: "sm" | "default" | "lg";
  /** Accessible name when no visible label points at `id`. */
  label?: string;
};

type SearchSelectProps<Option extends { id: string }> = FieldProps & {
  value: string | null;
  /** The chosen option, for its label; null while it loads. */
  chosen: Option | null;
  options: readonly Option[];
  state: "loading" | "error" | "ready";
  onOpenChange: (open: boolean) => void;
  search: string;
  onSearchChange: (value: string) => void;
  onSelect: (option: Option | null) => void;
  text: (option: Option) => string;
  row: (option: Option) => ReactNode;
  placeholder: string;
  searchLabel: string;
  emptyText: string;
  /** Offers "none" (null) first. */
  noneLabel?: string;
};

type NoneOption = { id: ""; none: true };
const NONE_OPTION: NoneOption = { id: "", none: true };
const isNone = (option: { id: string }): option is NoneOption =>
  option.id === "";

/** A select whose list comes from the server as you type. */
export function SearchSelect<Option extends { id: string }>({
  id,
  disabled,
  invalid,
  className,
  size = "default",
  label,
  value,
  chosen,
  options,
  state,
  onOpenChange,
  search,
  onSearchChange,
  onSelect,
  text,
  row,
  placeholder,
  searchLabel,
  emptyText,
  noneLabel,
}: SearchSelectProps<Option>) {
  const { t } = useTranslation();
  const items: (Option | NoneOption)[] =
    noneLabel !== undefined && !search.trim()
      ? [NONE_OPTION, ...options]
      : [...options];
  const textOf = (option: Option | NoneOption) =>
    isNone(option) ? (noneLabel ?? "") : text(option as Option);
  return (
    <Combobox<Option | NoneOption>
      items={items}
      // The server did the matching.
      filter={null}
      value={value ? (chosen ?? null) : null}
      disabled={disabled}
      inputValue={search}
      onInputValueChange={onSearchChange}
      onOpenChange={(open) => {
        if (!open) onSearchChange("");
        onOpenChange(open);
      }}
      onValueChange={(next) =>
        onSelect(!next || isNone(next) ? null : (next as Option))
      }
      isItemEqualToValue={(a, b) => a.id === b.id}
      itemToStringLabel={textOf}
    >
      <ComboboxTrigger
        id={id}
        aria-label={label}
        aria-invalid={invalid || undefined}
        className={cn(selectTriggerVariants({ size }), "min-w-0", className)}
      >
        <span
          className={cn(
            "min-w-0 flex-1 truncate",
            !value && "text-muted-foreground/72",
          )}
        >
          {value
            ? chosen
              ? text(chosen)
              : t("inventory:pickers.loading")
            : (noneLabel ?? placeholder)}
        </span>
        <ChevronsUpDown aria-hidden className="-me-1" />
      </ComboboxTrigger>
      <ComboboxPopup
        aria-label={label ?? placeholder}
        className="w-[min(26rem,var(--available-width))]"
        // Lets long names cut off instead of widening the popup past the screen.
        style={{ minWidth: 0 }}
      >
        <div className="border-b p-1.5">
          <ComboboxInput
            showTrigger={false}
            placeholder={searchLabel}
            aria-label={searchLabel}
          />
        </div>
        {state === "ready" ? (
          <>
            <ComboboxEmpty>{emptyText}</ComboboxEmpty>
            <ComboboxList>
              {(option: Option | NoneOption) => (
                <ComboboxItem
                  key={option.id || "none"}
                  value={option}
                  className="grid-cols-[1rem_minmax(0,1fr)] pointer-coarse:min-h-11"
                >
                  {isNone(option) ? (
                    <span className="text-muted-foreground">{noneLabel}</span>
                  ) : (
                    row(option as Option)
                  )}
                </ComboboxItem>
              )}
            </ComboboxList>
          </>
        ) : (
          <p
            role={state === "error" ? "alert" : "status"}
            className="px-3 py-3 text-muted-foreground text-sm"
          >
            {state === "error"
              ? t("inventory:pickers.error")
              : t("inventory:pickers.loading")}
          </p>
        )}
      </ComboboxPopup>
    </Combobox>
  );
}

export const stateOf = (query: {
  isError: boolean;
  data: unknown;
}): "loading" | "error" | "ready" =>
  query.data ? "ready" : query.isError ? "error" : "loading";

export function stockItemCode(item: { number: string; revision: string }) {
  return item.revision ? `${item.number} ${item.revision}` : item.number;
}

/**
 * One item that can be in stock. `siteId` makes the list show the stock of
 * that site; without it, of every site together.
 */
export function StockItemPicker({
  workspaceId,
  value,
  onChange,
  siteId,
  noneLabel,
  ...field
}: FieldProps & {
  workspaceId: string;
  value: string | null;
  onChange: (itemId: string | null, item: StockItemOption | null) => void;
  siteId?: string;
  noneLabel?: string;
}) {
  const { t } = useTranslation();
  const formatQuantity = useFormatQuantity();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const q = useDeferredValue(search.trim());
  const list = useStockItemOptions(workspaceId, { q, siteId }, open);
  const inList = list.data?.items.find((item) => item.id === value);
  const { data: chosen } = useStockItemOption(
    workspaceId,
    inList ? null : value,
  );
  return (
    <SearchSelect<StockItemOption>
      {...field}
      value={value}
      chosen={inList ?? chosen ?? null}
      options={list.data?.items ?? []}
      state={stateOf(list)}
      onOpenChange={setOpen}
      search={search}
      onSearchChange={setSearch}
      onSelect={(item) => onChange(item?.id ?? null, item)}
      text={(item) => `${stockItemCode(item)} · ${item.name}`}
      placeholder={t("inventory:pickers.item.placeholder")}
      searchLabel={t("inventory:pickers.item.search")}
      emptyText={
        q
          ? t("inventory:pickers.item.noMatch")
          : t("inventory:pickers.item.empty")
      }
      noneLabel={noneLabel}
      row={(item) => (
        <span className="flex min-w-0 items-center gap-2">
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate">{item.name}</span>
            <span className="truncate font-mono text-[11px] text-muted-foreground">
              {stockItemCode(item)}
            </span>
          </span>
          <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
            {formatQuantity(item.available, item.unit.code)}
          </span>
        </span>
      )}
    />
  );
}

/**
 * One stock location of a site. With `itemId`, the locations holding that
 * item come first, with how much is there.
 */
export function BinPicker({
  workspaceId,
  siteId,
  value,
  onChange,
  itemId,
  unitCode,
  noneLabel,
  disabled,
  ...field
}: FieldProps & {
  workspaceId: string;
  /** Null until a site is chosen: the field waits for it. */
  siteId: string | null;
  value: string | null;
  onChange: (binId: string | null, bin: StockBinOption | null) => void;
  itemId?: string | null;
  /** Written after the quantities of `itemId`. */
  unitCode?: string;
  noneLabel?: string;
}) {
  const { t } = useTranslation();
  const formatQuantity = useFormatQuantity();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const q = useDeferredValue(search.trim());
  const list = useStockBinOptions(
    workspaceId,
    { q, siteId: siteId ?? undefined, itemId: itemId ?? undefined },
    open && Boolean(siteId),
  );
  const inList = list.data?.bins.find((bin) => bin.id === value);
  const { data: chosen } = useStockBinOption(
    workspaceId,
    inList ? null : value,
  );
  return (
    <SearchSelect<StockBinOption>
      {...field}
      disabled={disabled || !siteId}
      value={value}
      chosen={inList ?? chosen ?? null}
      options={list.data?.bins ?? []}
      state={stateOf(list)}
      onOpenChange={setOpen}
      search={search}
      onSearchChange={setSearch}
      onSelect={(bin) => onChange(bin?.id ?? null, bin)}
      text={(bin) =>
        bin.name && bin.name !== bin.code
          ? `${bin.code} · ${bin.name}`
          : bin.code
      }
      placeholder={t("inventory:pickers.bin.placeholder")}
      searchLabel={t("inventory:pickers.bin.search")}
      emptyText={
        q
          ? t("inventory:pickers.bin.noMatch")
          : t("inventory:pickers.bin.empty")
      }
      noneLabel={noneLabel}
      row={(bin) => (
        <span className="flex min-w-0 items-center gap-2">
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate">
              {bin.code}
              {bin.name && bin.name !== bin.code && (
                <span className="text-muted-foreground"> · {bin.name}</span>
              )}
            </span>
            {(bin.path || !bin.nettable || !bin.active) && (
              <span className="truncate text-[11px] text-muted-foreground">
                {[
                  bin.path,
                  bin.nettable ? null : t("inventory:pickers.bin.notAvailable"),
                  bin.active ? null : t("inventory:pickers.bin.off"),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            )}
          </span>
          {itemId && bin.onHand !== null && (
            <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
              {formatQuantity(bin.onHand, unitCode)}
            </span>
          )}
        </span>
      )}
    />
  );
}

type SiteOption = { id: string; code: string; name: string };

/** One live site of the workspace; a chosen archived one keeps its name. */
export function SitePicker({
  workspaceId,
  value,
  onChange,
  noneLabel,
  excludeIds = [],
  ...field
}: FieldProps & {
  workspaceId: string;
  value: string | null;
  onChange: (siteId: string | null) => void;
  noneLabel?: string;
  excludeIds?: readonly string[];
}) {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const query = useSites(workspaceId, true);
  const sites = query.data ?? [];
  const needle = search.trim().toLocaleLowerCase();
  const options: SiteOption[] = sites.filter(
    (site) =>
      !site.archivedAt &&
      !excludeIds.includes(site.id) &&
      (!needle ||
        `${site.code} ${site.name}`.toLocaleLowerCase().includes(needle)),
  );
  return (
    <SearchSelect<SiteOption>
      {...field}
      value={value}
      chosen={sites.find((site) => site.id === value) ?? null}
      options={options}
      state={stateOf(query)}
      onOpenChange={() => {}}
      search={search}
      onSearchChange={setSearch}
      onSelect={(site) => onChange(site?.id ?? null)}
      text={(site) => site.name}
      placeholder={t("inventory:pickers.site.placeholder")}
      searchLabel={t("inventory:pickers.site.search")}
      emptyText={
        needle
          ? t("inventory:pickers.site.noMatch")
          : t("inventory:pickers.site.empty")
      }
      noneLabel={noneLabel}
      row={(site) => (
        <span className="flex min-w-0 items-center gap-2">
          <span className="min-w-0 flex-1 truncate">{site.name}</span>
          <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
            {site.code}
          </span>
        </span>
      )}
    />
  );
}

/**
 * A quantity as decimal text: what the API takes, never a rounded number.
 * A comma is read as the decimal point.
 */
export function QuantityInput({
  id,
  value,
  onChange,
  unitCode,
  decimals,
  invalid,
  disabled,
  className,
  label,
  placeholder,
  autoFocus,
  onEnter,
}: {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  unitCode?: string | null;
  /** Decimal places the unit allows; more can't be typed. */
  decimals?: number;
  invalid?: boolean;
  disabled?: boolean;
  className?: string;
  label?: string;
  placeholder?: string;
  autoFocus?: boolean;
  onEnter?: () => void;
}) {
  const places = decimals ?? 6;
  const pattern =
    places === 0
      ? /^\d{0,12}$/
      : new RegExp(`^\\d{0,12}(\\.\\d{0,${places}})?$`);
  return (
    <span className={cn("relative block", className)}>
      <Input
        id={id}
        type="text"
        inputMode={places === 0 ? "numeric" : "decimal"}
        autoComplete="off"
        autoFocus={autoFocus}
        value={value}
        disabled={disabled}
        aria-invalid={invalid || undefined}
        aria-label={label}
        placeholder={placeholder}
        onChange={(event) => {
          const next = event.target.value.replace(",", ".").trim();
          if (pattern.test(next)) onChange(next);
        }}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || !onEnter) return;
          event.preventDefault();
          onEnter();
        }}
        className={cn(
          "tabular-nums",
          unitCode && "[&_[data-slot=input]]:pe-14",
        )}
      />
      {unitCode && (
        <span
          aria-hidden
          className="-translate-y-1/2 pointer-events-none absolute end-3 top-1/2 max-w-10 truncate text-muted-foreground text-xs"
        >
          {unitCode}
        </span>
      )}
    </span>
  );
}

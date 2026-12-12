import { ChevronsUpDown } from "lucide-react";
import { useDeferredValue, useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxTrigger,
} from "@/components/ui/combobox";
import { selectTriggerVariants } from "@/components/ui/select";
import type { UnitSummary } from "@/fetchers/service/units";
import { useUnit, useUnitOptions } from "@/hooks/queries/service/use-units";
import { cn } from "@/lib/cn";

/** "Pump 200 · SN-0042", or just the name. */
export function unitLabel(unit: Pick<UnitSummary, "name" | "serialNumber">) {
  return unit.serialNumber ? `${unit.name} · ${unit.serialNumber}` : unit.name;
}

/** What is in warranty today. Worked out from dates, never stored. */
export function WarrantyBadge({
  unit,
  className,
}: {
  unit: Pick<
    UnitSummary,
    "warranty" | "labourWarrantyEnds" | "partsWarrantyEnds"
  >;
  className?: string;
}) {
  const { t } = useTranslation();
  const { labour, parts } = unit.warranty;
  const label =
    labour && parts
      ? t("service:units.warranty.covered")
      : labour
        ? t("service:units.warranty.labourOnly")
        : parts
          ? t("service:units.warranty.partsOnly")
          : unit.labourWarrantyEnds || unit.partsWarrantyEnds
            ? t("service:units.warranty.expired")
            : t("service:units.warranty.none");
  return (
    <Badge
      variant="outline"
      className={cn("gap-1.5 font-medium", className)}
      data-testid="warranty-badge"
    >
      <span
        aria-hidden
        className={cn(
          "size-1.5 shrink-0 rounded-full",
          labour && parts
            ? "bg-(--status-completed)"
            : labour || parts
              ? "bg-(--status-started)"
              : "bg-(--status-backlog)",
        )}
      />
      {label}
    </Badge>
  );
}

/**
 * One product at a customer, found as you type by its serial number, name,
 * item or customer. With `customerId` only that customer's units are
 * offered. `onChange` also gets the unit picked.
 */
export function UnitPicker({
  workspaceId,
  customerId,
  value,
  onChange,
  disabled,
  noneLabel,
  id,
  label,
  invalid,
  className,
}: {
  workspaceId: string;
  customerId?: string | null;
  value: string | null;
  onChange: (unitId: string | null, unit: UnitSummary | null) => void;
  disabled?: boolean;
  /** Offers "none" (null) first. */
  noneLabel?: string;
  id?: string;
  /** Accessible name when no visible label points at `id`. */
  label?: string;
  invalid?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const q = useDeferredValue(search.trim());
  const list = useUnitOptions(
    workspaceId,
    {
      status: "current",
      ...(customerId ? { customerId } : {}),
      ...(q ? { q } : {}),
    },
    open,
  );
  const options = list.data?.units ?? [];
  const inList = options.find((option) => option.id === value);
  const { data: detail } = useUnit(workspaceId, inList ? null : value);
  const chosen = inList ?? detail ?? null;
  const placeholder = t("service:units.picker.placeholder");
  // `null` stands for "none" in the list.
  const items: (UnitSummary | null)[] =
    noneLabel !== undefined && !search.trim() ? [null, ...options] : options;

  return (
    <Combobox<UnitSummary | null>
      items={items}
      // The server did the matching.
      filter={null}
      value={value ? chosen : null}
      disabled={disabled}
      inputValue={search}
      onInputValueChange={setSearch}
      onOpenChange={(next) => {
        if (!next) setSearch("");
        setOpen(next);
      }}
      onValueChange={(next) => onChange(next?.id ?? null, next ?? null)}
      isItemEqualToValue={(a, b) => a?.id === b?.id}
      itemToStringLabel={(option) =>
        option ? unitLabel(option) : (noneLabel ?? "")
      }
    >
      <ComboboxTrigger
        id={id}
        aria-label={label}
        aria-invalid={invalid || undefined}
        className={cn(selectTriggerVariants(), "min-w-0", className)}
      >
        <span
          className={cn(
            "min-w-0 flex-1 truncate",
            !value && "text-muted-foreground/72",
          )}
        >
          {value
            ? chosen
              ? unitLabel(chosen)
              : t("service:units.picker.loading")
            : (noneLabel ?? placeholder)}
        </span>
        <ChevronsUpDown aria-hidden className="-me-1" />
      </ComboboxTrigger>
      <ComboboxPopup
        aria-label={label ?? placeholder}
        className="w-[min(26rem,var(--available-width))]"
      >
        <div className="border-b p-1.5">
          <ComboboxInput
            showTrigger={false}
            placeholder={t("service:units.picker.search")}
            aria-label={t("service:units.picker.search")}
          />
        </div>
        {list.data ? (
          <>
            <ComboboxEmpty>{t("service:units.picker.none")}</ComboboxEmpty>
            <ComboboxList>
              {(option: UnitSummary | null) => (
                <ComboboxItem
                  key={option?.id ?? "none"}
                  value={option}
                  className="grid-cols-[1rem_minmax(0,1fr)] pointer-coarse:min-h-11"
                >
                  {option ? (
                    <span className="block min-w-0">
                      <span className="flex items-center justify-between gap-2">
                        <span className="truncate font-medium">
                          {option.name}
                        </span>
                        <WarrantyBadge unit={option} className="shrink-0" />
                      </span>
                      <span className="block truncate text-muted-foreground text-xs">
                        {[option.serialNumber, option.customer.name]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </span>
                  ) : (
                    <span className="text-muted-foreground">{noneLabel}</span>
                  )}
                </ComboboxItem>
              )}
            </ComboboxList>
          </>
        ) : (
          <p
            role={list.isError ? "alert" : "status"}
            className="px-3 py-3 text-muted-foreground text-sm"
          >
            {list.isError
              ? t("service:units.picker.error")
              : t("service:units.picker.loading")}
          </p>
        )}
      </ComboboxPopup>
    </Combobox>
  );
}

import { ChevronsUpDown } from "lucide-react";
import { useDeferredValue, useState } from "react";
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
import { selectTriggerVariants } from "@/components/ui/select";
import type { SupplierSummary } from "@/fetchers/purchasing/suppliers";
import { usePurchasingSettings } from "@/hooks/queries/purchasing/use-purchase-requests";
import {
  useSupplier,
  useSupplierOptions,
} from "@/hooks/queries/purchasing/use-suppliers";
import { cn } from "@/lib/cn";

export type SupplierOption = Pick<
  SupplierSummary,
  "id" | "number" | "name" | "status" | "currency" | "approved"
>;

const NONE: SupplierOption = {
  id: "",
  number: "",
  name: "",
  status: "active",
  currency: "",
  approved: true,
};

/**
 * One supplier that can be ordered from (active, or waiting for approval),
 * found as you type. A chosen supplier that was turned off since keeps its
 * name. Holds only the id; `onChange` also gets the supplier picked.
 */
export function SupplierPicker({
  workspaceId,
  value,
  onChange,
  disabled,
  noneLabel,
  itemId,
  id,
  label,
  invalid,
  size = "default",
  className,
}: {
  workspaceId: string;
  value: string | null;
  onChange: (
    supplierId: string | null,
    supplier: SupplierOption | null,
  ) => void;
  disabled?: boolean;
  /** Offers "none" (null) first. */
  noneLabel?: string;
  /** Only suppliers that sell this item. */
  itemId?: string;
  id?: string;
  /** Accessible name when no visible label points at `id`. */
  label?: string;
  invalid?: boolean;
  size?: "sm" | "default" | "lg";
  className?: string;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const q = useDeferredValue(search.trim());
  const list = useSupplierOptions(
    workspaceId,
    { status: "usable", ...(q ? { q } : {}), ...(itemId ? { itemId } : {}) },
    open,
  );
  const settings = usePurchasingSettings(workspaceId, open);
  const options = list.data?.suppliers ?? [];
  const inList = options.find((option) => option.id === value);
  const { data: detail } = useSupplier(workspaceId, inList ? null : value);
  const chosen: SupplierOption | null =
    inList ??
    (detail
      ? {
          id: detail.id,
          number: detail.number,
          name: detail.name,
          status: detail.status,
          currency: detail.currency,
          approved: detail.approval.approved,
        }
      : null);
  const items: SupplierOption[] =
    noneLabel !== undefined && !search.trim() ? [NONE, ...options] : options;

  return (
    <Combobox<SupplierOption>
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
      onValueChange={(next) =>
        next?.id ? onChange(next.id, next) : onChange(null, null)
      }
      isItemEqualToValue={(a, b) => a.id === b.id}
      itemToStringLabel={(option) => option.name}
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
            ? (chosen?.name ?? t("purchasing:suppliers.picker.loading"))
            : (noneLabel ?? t("purchasing:suppliers.picker.placeholder"))}
        </span>
        <ChevronsUpDown aria-hidden className="-me-1" />
      </ComboboxTrigger>
      <ComboboxPopup
        aria-label={label ?? t("purchasing:suppliers.picker.placeholder")}
        // A long name is cut off instead of widening the list.
        className="w-[min(26rem,var(--available-width))]"
      >
        <div className="border-b p-1.5">
          <ComboboxInput
            showTrigger={false}
            placeholder={t("purchasing:suppliers.picker.search")}
            aria-label={t("purchasing:suppliers.picker.search")}
          />
        </div>
        {list.data ? (
          <>
            <ComboboxEmpty>
              {q || itemId
                ? t("purchasing:suppliers.picker.noMatch")
                : t("purchasing:suppliers.picker.empty")}
            </ComboboxEmpty>
            <ComboboxList>
              {(option: SupplierOption) => (
                <ComboboxItem
                  key={option.id || "none"}
                  value={option}
                  className="grid-cols-[1rem_minmax(0,1fr)] pointer-coarse:min-h-11"
                >
                  {option.id ? (
                    <SupplierRow
                      supplier={option}
                      approvalRequired={
                        settings.data?.requireApprovedSupplier ?? false
                      }
                    />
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
              ? t("purchasing:suppliers.picker.error")
              : t("purchasing:suppliers.picker.loading")}
          </p>
        )}
      </ComboboxPopup>
    </Combobox>
  );
}

function SupplierRow({
  supplier,
  approvalRequired,
}: {
  supplier: SupplierOption;
  approvalRequired: boolean;
}) {
  const { t } = useTranslation();
  const pending = supplier.status === "pending";
  return (
    <span className="flex min-w-0 items-center gap-2">
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate">{supplier.name}</span>
        <span className="truncate font-mono text-[11px] text-muted-foreground">
          {supplier.number}
        </span>
      </span>
      {!supplier.approved && (pending || approvalRequired) && (
        <span className="shrink-0 text-muted-foreground text-xs">
          {pending
            ? t("purchasing:suppliers.picker.pending")
            : t("purchasing:suppliers.picker.notApproved")}
        </span>
      )}
    </span>
  );
}

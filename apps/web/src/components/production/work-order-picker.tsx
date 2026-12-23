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
import type { WorkOrderSummary } from "@/fetchers/production/work-orders";
import {
  useWorkOrder,
  useWorkOrderOptions,
} from "@/hooks/queries/production/use-work-orders";
import { cn } from "@/lib/cn";
import { useWorkOrderStatusLabels } from "./status";

type Option = Pick<WorkOrderSummary, "id" | "number" | "status" | "item">;

const NONE: Option = {
  id: "",
  number: "",
  status: "draft",
  item: { id: "", number: "", revision: "", name: "", unit: "" },
};

/**
 * One work order, found as you type by its number, item, reference or
 * customer. Offers the open ones; a chosen order keeps its name after it
 * closes. `onChange` also gets the order picked.
 */
export function WorkOrderPicker({
  workspaceId,
  value,
  onChange,
  status = "open",
  disabled,
  noneLabel,
  id,
  label,
  invalid,
  className,
}: {
  workspaceId: string;
  value: string | null;
  onChange: (orderId: string | null, order: Option | null) => void;
  /** Statuses to offer, separated by commas. */
  status?: string;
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
  const statuses = useWorkOrderStatusLabels();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const q = useDeferredValue(search.trim());
  const list = useWorkOrderOptions(
    workspaceId,
    { status, ...(q ? { q } : {}) },
    { enabled: open },
  );
  const options: Option[] = list.data?.orders ?? [];
  const inList = options.find((option) => option.id === value);
  const { data: detail } = useWorkOrder(workspaceId, inList ? null : value);
  const chosen: Option | null = inList ?? detail ?? null;
  const placeholder = t("production:orders.picker.placeholder");

  return (
    <Combobox<Option>
      items={
        noneLabel !== undefined && !search.trim() ? [NONE, ...options] : options
      }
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
      itemToStringLabel={(option) => option.number}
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
              ? `${chosen.number} · ${chosen.item.name}`
              : t("production:orders.picker.loading")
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
            placeholder={t("production:orders.picker.search")}
            aria-label={t("production:orders.picker.search")}
          />
        </div>
        {list.data ? (
          <>
            <ComboboxEmpty>{t("production:orders.picker.none")}</ComboboxEmpty>
            <ComboboxList>
              {(option: Option) => (
                <ComboboxItem
                  key={option.id || "none"}
                  value={option}
                  className="grid-cols-[1rem_minmax(0,1fr)] pointer-coarse:min-h-11"
                >
                  {option.id ? (
                    <span className="block min-w-0">
                      <span className="flex items-baseline justify-between gap-2">
                        <span className="truncate font-medium">
                          {option.number}
                        </span>
                        <span className="shrink-0 text-muted-foreground text-xs">
                          {statuses[option.status]}
                        </span>
                      </span>
                      <span className="block truncate text-muted-foreground text-xs">
                        {option.item.number} {option.item.name}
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
              ? t("production:orders.picker.error")
              : t("production:orders.picker.loading")}
          </p>
        )}
      </ComboboxPopup>
    </Combobox>
  );
}

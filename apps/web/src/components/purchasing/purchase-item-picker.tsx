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
import type { ItemSummary } from "@/fetchers/item/item";
import { useItems } from "@/hooks/queries/item/use-items";
import { cn } from "@/lib/cn";

export type PurchaseItem = Pick<
  ItemSummary,
  "id" | "number" | "revision" | "name" | "unit"
>;

export const itemCode = (item: { number: string; revision: string }) =>
  item.revision ? `${item.number} ${item.revision}` : item.number;

/**
 * One item of any kind (a service can be bought too), found as you type.
 * The form holds the whole item, so its unit is at hand.
 */
export function PurchaseItemPicker({
  workspaceId,
  value,
  onChange,
  excludeIds = [],
  id,
  label,
  className,
}: {
  workspaceId: string;
  value: PurchaseItem | null;
  onChange: (item: PurchaseItem) => void;
  excludeIds?: readonly string[];
  id?: string;
  /** Accessible name when no visible label points at `id`. */
  label?: string;
  className?: string;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const q = useDeferredValue(search.trim());
  const list = useItems(workspaceId, { ...(q ? { q } : {}), limit: 30 }, open);
  const options: PurchaseItem[] = (list.data?.items ?? []).filter(
    (item) => !excludeIds.includes(item.id),
  );
  const searchLabel = t("purchasing:suppliers.items.searchItem");
  const placeholder = t("purchasing:suppliers.items.chooseItem");

  return (
    <Combobox<PurchaseItem>
      items={options}
      // The server did the matching.
      filter={null}
      value={value}
      inputValue={search}
      onInputValueChange={setSearch}
      onOpenChange={(next) => {
        if (!next) setSearch("");
        setOpen(next);
      }}
      onValueChange={(next) => next && onChange(next)}
      isItemEqualToValue={(a, b) => a.id === b.id}
      itemToStringLabel={(item) => item.name}
    >
      <ComboboxTrigger
        id={id}
        aria-label={label}
        className={cn(
          selectTriggerVariants({ size: "default" }),
          "min-w-0",
          className,
        )}
      >
        <span
          className={cn(
            "min-w-0 flex-1 truncate",
            !value && "text-muted-foreground/72",
          )}
        >
          {value ? `${itemCode(value)} · ${value.name}` : placeholder}
        </span>
        <ChevronsUpDown aria-hidden className="-me-1" />
      </ComboboxTrigger>
      <ComboboxPopup
        aria-label={label ?? placeholder}
        // A long name is cut off instead of widening the list.
        className="w-[min(26rem,var(--available-width))]"
      >
        <div className="border-b p-1.5">
          <ComboboxInput
            showTrigger={false}
            placeholder={searchLabel}
            aria-label={searchLabel}
          />
        </div>
        {list.data ? (
          <>
            <ComboboxEmpty>
              {t("purchasing:suppliers.items.noItemMatch")}
            </ComboboxEmpty>
            <ComboboxList>
              {(item: PurchaseItem) => (
                <ComboboxItem
                  key={item.id}
                  value={item}
                  className="grid-cols-[1rem_minmax(0,1fr)] pointer-coarse:min-h-11"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate">{item.name}</span>
                      <span className="truncate font-mono text-[11px] text-muted-foreground">
                        {itemCode(item)}
                      </span>
                    </span>
                    <span className="shrink-0 text-muted-foreground text-xs">
                      {item.unit.code}
                    </span>
                  </span>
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
              ? t("purchasing:suppliers.items.itemsError")
              : t("purchasing:suppliers.picker.loading")}
          </p>
        )}
      </ComboboxPopup>
    </Combobox>
  );
}

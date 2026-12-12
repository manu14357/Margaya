import { useDeferredValue, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  type FieldProps,
  SearchSelect,
  stateOf,
  stockItemCode,
} from "@/components/inventory/pickers";
import type { ItemSummary } from "@/fetchers/item/item";
import { useItem, useItems } from "@/hooks/queries/item/use-items";

export type ServiceItem = Pick<
  ItemSummary,
  "id" | "number" | "revision" | "name"
>;

/** One item of the Items app, kept in stock or not, found as you type. */
export function ServiceItemPicker({
  workspaceId,
  value,
  onChange,
  noneLabel,
  ...field
}: FieldProps & {
  workspaceId: string;
  value: string | null;
  onChange: (itemId: string | null, item: ServiceItem | null) => void;
  noneLabel?: string;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const q = useDeferredValue(search.trim());
  const list = useItems(workspaceId, { ...(q ? { q } : {}), limit: 30 }, open);
  const options: ServiceItem[] = list.data?.items ?? [];
  const inList = options.find((item) => item.id === value);
  const { data: chosen } = useItem(workspaceId, inList ? "" : (value ?? ""));
  return (
    <SearchSelect<ServiceItem>
      {...field}
      value={value}
      chosen={inList ?? chosen ?? null}
      options={options}
      state={stateOf(list)}
      onOpenChange={setOpen}
      search={search}
      onSearchChange={setSearch}
      onSelect={(item) => onChange(item?.id ?? null, item)}
      text={(item) => `${stockItemCode(item)} · ${item.name}`}
      placeholder={t("inventory:pickers.item.placeholder")}
      searchLabel={t("inventory:pickers.item.search")}
      emptyText={t("inventory:pickers.item.noMatch")}
      noneLabel={noneLabel}
      row={(item) => (
        <span className="flex min-w-0 flex-col">
          <span className="truncate">{item.name}</span>
          <span className="truncate font-mono text-[11px] text-muted-foreground">
            {stockItemCode(item)}
          </span>
        </span>
      )}
    />
  );
}

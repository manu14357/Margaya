import { Search } from "lucide-react";
import { useDeferredValue, useState } from "react";
import { useTranslation } from "react-i18next";
import { Input } from "@/components/ui/input";
import type { ItemPickerItem } from "@/fetchers/item-method/item-method";
import { useItemPicker } from "@/hooks/queries/item-method/use-item-methods";
import { cn } from "@/lib/cn";
import { itemCode } from "./item-method-ui";

/**
 * Search-as-you-type list of the workspace's current, active items, limited
 * to the kinds a slot accepts (components: part, material, consumable;
 * tools: tool). The parent item is left out of its own component list.
 */
export function ItemPicker({
  workspaceId,
  kinds,
  excludeIds = [],
  changeId,
  value,
  onChange,
  label,
}: {
  workspaceId: string;
  kinds: readonly string[];
  excludeIds?: readonly string[];
  /** A change request's draft: its own new parts are offered too. */
  changeId?: string | null;
  value: ItemPickerItem | null;
  onChange: (item: ItemPickerItem) => void;
  label: string;
}) {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const q = useDeferredValue(search.trim());
  const singleKind = kinds.length === 1 ? kinds[0] : undefined;
  const { data, isPending, isError } = useItemPicker(workspaceId, {
    ...(q ? { q } : {}),
    ...(changeId ? { changeId } : {}),
    ...(singleKind ? { kind: singleKind as never } : {}),
  });
  const excluded = new Set(excludeIds);
  const items = (data?.items ?? []).filter(
    (item) => kinds.includes(item.kind) && !excluded.has(item.id),
  );

  return (
    <div className="space-y-1.5">
      <div className="relative">
        <Search
          aria-hidden
          className="-translate-y-1/2 pointer-events-none absolute z-10 start-2.5 top-1/2 size-4 text-muted-foreground"
        />
        <Input
          type="search"
          aria-label={label}
          placeholder={t("itemMethods:picker.search")}
          className="ps-8"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>
      <div
        role="listbox"
        aria-label={label}
        className="max-h-56 overflow-y-auto rounded-md border border-border bg-card"
      >
        {isError ? (
          <p className="px-3 py-3 text-muted-foreground text-sm">
            {t("itemMethods:common.loadError")}
          </p>
        ) : isPending ? (
          <p className="px-3 py-3 text-muted-foreground text-sm">
            {t("itemMethods:common.loading")}
          </p>
        ) : items.length === 0 ? (
          <p className="px-3 py-3 text-muted-foreground text-sm">
            {t("itemMethods:picker.empty")}
          </p>
        ) : (
          items.map((item) => {
            const selected = value?.id === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={selected}
                onClick={() => onChange(item)}
                className={cn(
                  "flex min-h-10 w-full flex-col items-start gap-0.5 border-border/60 border-b px-3 py-1.5 text-start text-sm last:border-b-0 hover:bg-accent focus-visible:bg-accent focus-visible:outline-none pointer-coarse:min-h-11 sm:flex-row sm:items-center sm:gap-2",
                  selected && "bg-accent",
                )}
              >
                <span className="shrink-0 font-mono text-muted-foreground text-xs">
                  {itemCode(item)}
                </span>
                <span className="min-w-0 max-w-full truncate">{item.name}</span>
                <span className="text-muted-foreground text-xs sm:ms-auto">
                  {item.unit.code}
                </span>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}

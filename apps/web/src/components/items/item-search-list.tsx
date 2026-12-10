import { Check, Search } from "lucide-react";
import { useDeferredValue, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import type { ItemSummary } from "@/fetchers/item/item";
import { useItems } from "@/hooks/queries/item/use-items";
import { cn } from "@/lib/cn";
import { useRevisionLabel } from "./item-ui";

const optionClassName =
  "flex w-full min-w-0 items-center gap-2 px-2 py-1.5 text-left text-xs transition-colors hover:bg-accent/50 focus-visible:bg-accent/50 focus-visible:outline-none disabled:pointer-events-none disabled:opacity-64 pointer-coarse:min-h-11";

/**
 * Search-as-you-type over the workspace's current items (active ones, 20 at
 * a time). Chosen ids show a check; `onPick` gets the whole summary.
 */
export function ItemSearchList({
  workspaceId,
  chosenIds = [],
  excludeIds = [],
  disabled,
  onPick,
  label,
  autoFocus = true,
}: {
  workspaceId: string;
  chosenIds?: readonly string[];
  excludeIds?: readonly string[];
  disabled?: boolean;
  onPick: (item: ItemSummary) => void;
  label: string;
  autoFocus?: boolean;
}) {
  const { t } = useTranslation();
  const revLabel = useRevisionLabel();
  const inputRef = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState("");
  const q = useDeferredValue(search.trim());
  const items = useItems(workspaceId, { ...(q ? { q } : {}), limit: 20 });
  const excluded = new Set(excludeIds);
  const chosen = new Set(chosenIds);
  const rows = (items.data?.items ?? []).filter(
    (item) => !excluded.has(item.id),
  );

  useEffect(() => {
    if (!autoFocus) return;
    const handle = setTimeout(() => inputRef.current?.focus(), 50);
    return () => clearTimeout(handle);
  }, [autoFocus]);

  return (
    <>
      <div className="flex items-center gap-2 border-border border-b p-2">
        <Search aria-hidden className="size-3 text-muted-foreground" />
        <Input
          ref={inputRef}
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder={label}
          aria-label={label}
          className="h-auto border-none p-0 shadow-none focus-visible:ring-0 !bg-transparent"
        />
      </div>
      <div className="max-h-72 overflow-y-auto py-1">
        {items.isPending ? (
          <div className="flex flex-col gap-1.5 px-2 py-1">
            <Skeleton className="h-5 w-full" />
            <Skeleton className="h-5 w-full" />
            <Skeleton className="h-5 w-full" />
          </div>
        ) : items.isError ? (
          <p
            role="alert"
            className="px-2 py-1.5 text-destructive-foreground text-xs"
          >
            {t("items:picker.loadError")}
          </p>
        ) : rows.length === 0 ? (
          <p className="px-2 py-1.5 text-muted-foreground text-xs">
            {t("items:picker.none")}
          </p>
        ) : (
          rows.map((item) => (
            <button
              key={item.id}
              type="button"
              className={optionClassName}
              disabled={disabled}
              aria-pressed={chosen.has(item.id)}
              onClick={() => onPick(item)}
            >
              <span className="shrink-0 font-mono text-muted-foreground">
                {item.revision
                  ? `${item.number} · ${revLabel(item.revision)}`
                  : item.number}
              </span>
              <span className="min-w-0 flex-1 truncate">{item.name}</span>
              <Check
                aria-hidden
                className={cn(
                  "size-3.5 shrink-0",
                  !chosen.has(item.id) && "invisible",
                )}
              />
            </button>
          ))
        )}
      </div>
    </>
  );
}

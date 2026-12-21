import { SearchX } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  EmptyState,
  ListRows,
  LoadError,
  OptionSelect,
  RowsSkeleton,
} from "@/components/maintenance/maintenance-common";
import { Button } from "@/components/ui/button";
import { useSites } from "@/hooks/queries/site/use-sites";

// What the stock, movements, locations and kanban lists share: the search
// text that follows the address, the site filter, and the list itself with
// its loading, failed, empty and "more" states.

const SEARCH_DEBOUNCE_MS = 250;

/** The search box's text; the address follows after a pause in typing. */
export function useSearchText(
  q: string | undefined,
  onChange: (q: string) => void,
) {
  const [text, setText] = useState(q ?? "");
  // The address as it is when the pause ends: a filter changed or cleared
  // meanwhile must not come back with the search.
  const latest = useRef({ q, onChange });
  useEffect(() => {
    latest.current = { q, onChange };
  });
  useEffect(() => {
    if (text.trim() === (latest.current.q ?? "")) return;
    const timer = setTimeout(() => {
      if (text.trim() === (latest.current.q ?? "")) return;
      latest.current.onChange(text.trim());
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [text]);
  return [text, setText] as const;
}

/** Shown once there are two sites to choose from, or one is chosen. */
export function SiteFilter({
  workspaceId,
  value,
  onChange,
}: {
  workspaceId: string;
  value: string | undefined;
  onChange: (siteId: string) => void;
}) {
  const { t } = useTranslation();
  const sites = useSites(workspaceId);
  if ((sites.data?.length ?? 0) < 2 && !value) return null;
  return (
    <OptionSelect
      size="sm"
      label={t("inventory:stock.filterSite")}
      value={value ?? null}
      noneLabel={t("inventory:stock.siteAll")}
      options={(sites.data ?? []).map((site) => ({
        value: site.id,
        label: site.name,
      }))}
      onChange={(next) => onChange(next ?? "")}
    />
  );
}

type Pages<Page> = {
  data?: { pages: Page[] };
  isPending: boolean;
  isError: boolean;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  fetchNextPage: () => unknown;
  refetch: () => unknown;
};

export function PagedList<Page, Row>({
  query,
  rows: rowsOf,
  label,
  row,
  filtered,
  onClear,
  empty,
}: {
  query: Pages<Page>;
  rows: (page: Page) => readonly Row[];
  label: string;
  row: (row: Row) => ReactNode;
  /** A filter hides rows: the empty list offers to clear it. */
  filtered?: boolean;
  onClear?: () => void;
  empty: ReactNode;
}) {
  const { t } = useTranslation();
  const rows = query.data?.pages.flatMap((page) => [...rowsOf(page)]) ?? [];
  if (query.isPending) return <RowsSkeleton />;
  if (query.isError && rows.length === 0) {
    return <LoadError onRetry={() => void query.refetch()} />;
  }
  if (rows.length === 0) {
    return filtered ? (
      <EmptyState
        icon={<SearchX aria-hidden />}
        title={t("inventory:stock.noMatchTitle")}
        description={t("inventory:stock.noMatchDescription")}
        action={
          onClear && (
            <Button variant="outline" size="sm" onClick={onClear}>
              {t("inventory:stock.clearFilters")}
            </Button>
          )
        }
      />
    ) : (
      empty
    );
  }
  return (
    <>
      <ListRows label={label}>{rows.map(row)}</ListRows>
      {query.hasNextPage && (
        <div className="flex justify-center py-3">
          <Button
            variant="outline"
            size="sm"
            loading={query.isFetchingNextPage}
            onClick={() => void query.fetchNextPage()}
          >
            {t("inventory:stock.more")}
          </Button>
        </div>
      )}
    </>
  );
}

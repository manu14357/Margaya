import { Link, useNavigate } from "@tanstack/react-router";
import { ListChecks, Plus, SearchX } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import ExportCsvButton from "@/components/app-record/export-csv-button";
import { PageActions } from "@/components/common/page-actions";
import {
  EmptyState,
  HeaderAction,
  ListRowLink,
  ListRows,
  ListToolbar,
  LoadError,
  MetaLine,
  OptionSelect,
  RowsSkeleton,
  ToolbarSearch,
} from "@/components/maintenance/maintenance-common";
import { Button } from "@/components/ui/button";
import { CompactDate } from "@/components/ui/compact-date";
import type {
  CountListQuery,
  StockCountSummary,
} from "@/fetchers/inventory/counts";
import { useCounts } from "@/hooks/queries/inventory/use-counts";
import { useSites } from "@/hooks/queries/site/use-sites";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import type { ModuleTabProps } from "@/lib/module-search";
import { CountFormDialog } from "./count-form-dialog";
import { CountStatusBadge, useCountStatusLabels } from "./count-labels";

const SEARCH_DEBOUNCE_MS = 250;
type StatusFilter = NonNullable<CountListQuery["status"]>;

/** Every stock count, newest first. */
export function CountsTab({
  workspaceId,
  search,
  onSearchChange,
}: ModuleTabProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const labels = useCountStatusLabels();
  const { canReadStock, canCountStock } = useWorkspacePermission();
  const canPlan = canReadStock() && canCountStock();
  const [creating, setCreating] = useState(false);
  const [text, setText] = useState(search.q ?? "");
  const statuses: readonly StatusFilter[] = [
    "open",
    "draft",
    "counting",
    "confirmed",
    "in_approval",
    "posted",
    "cancelled",
  ];
  const status = statuses.find((known) => known === search.status);

  // The address follows the typing after a pause.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the text starts the timer
  useEffect(() => {
    if (text.trim() === (search.q ?? "")) return;
    const timer = setTimeout(
      () => onSearchChange({ q: text.trim() }),
      SEARCH_DEBOUNCE_MS,
    );
    return () => clearTimeout(timer);
  }, [text]);

  const sites = useSites(workspaceId);
  const filters = { q: search.q, status, siteId: search.siteId };
  const counts = useCounts(workspaceId, filters);
  const rows = counts.data?.pages.flatMap((page) => page.counts) ?? [];
  const filtered = Boolean(search.q || status || search.siteId);

  const add = canPlan && (
    <Button size="sm" onClick={() => setCreating(true)}>
      <Plus aria-hidden />
      {t("inventory:counts.new")}
    </Button>
  );

  return (
    <>
      <PageActions>
        {canPlan && (
          <HeaderAction
            icon={Plus}
            label={t("inventory:counts.new")}
            onClick={() => setCreating(true)}
          />
        )}
      </PageActions>
      <ListToolbar
        trailing={
          canReadStock() && rows.length > 0 ? (
            <ExportCsvButton
              workspaceId={workspaceId}
              recordType="inventory_count"
              query={filters}
            />
          ) : undefined
        }
      >
        <ToolbarSearch
          value={text}
          onChange={setText}
          label={t("inventory:counts.search")}
        />
        <OptionSelect
          size="sm"
          label={t("inventory:counts.filterStatus")}
          value={status ?? null}
          noneLabel={t("inventory:counts.statusAll")}
          options={statuses.map((value) => ({
            value,
            label:
              value === "open"
                ? t("inventory:counts.statusOpen")
                : labels[value],
          }))}
          onChange={(next) => onSearchChange({ status: next ?? "" })}
        />
        {((sites.data?.length ?? 0) > 1 || search.siteId) && (
          <OptionSelect
            size="sm"
            label={t("inventory:counts.filterSite")}
            value={search.siteId ?? null}
            noneLabel={t("inventory:counts.siteAll")}
            options={(sites.data ?? []).map((site) => ({
              value: site.id,
              label: site.name,
            }))}
            onChange={(next) => onSearchChange({ siteId: next ?? "" })}
          />
        )}
      </ListToolbar>
      {counts.isPending ? (
        <RowsSkeleton />
      ) : counts.isError && rows.length === 0 ? (
        <LoadError onRetry={() => void counts.refetch()} />
      ) : rows.length === 0 ? (
        filtered ? (
          <EmptyState
            icon={<SearchX aria-hidden />}
            title={t("inventory:counts.noMatchTitle")}
            description={t("inventory:counts.noMatchDescription")}
            action={
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setText("");
                  onSearchChange({ q: "", status: "", siteId: "" });
                }}
              >
                {t("inventory:counts.clearFilters")}
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon={<ListChecks aria-hidden />}
            title={t("inventory:counts.emptyTitle")}
            description={t("inventory:counts.emptyDescription")}
            action={add || undefined}
          />
        )
      ) : (
        <>
          <ListRows label={t("inventory:tabs.counts")}>
            {rows.map((count) => (
              <CountRow
                key={count.id}
                workspaceId={workspaceId}
                count={count}
              />
            ))}
          </ListRows>
          {counts.hasNextPage && (
            <div className="flex justify-center py-3">
              <Button
                variant="outline"
                size="sm"
                loading={counts.isFetchingNextPage}
                onClick={() => void counts.fetchNextPage()}
              >
                {t("inventory:counts.more")}
              </Button>
            </div>
          )}
        </>
      )}
      <CountFormDialog
        workspaceId={workspaceId}
        open={creating}
        onOpenChange={setCreating}
        onSaved={(count) =>
          void navigate({
            to: "/dashboard/workspace/$workspaceId/inventory/counts/$countId",
            params: { workspaceId, countId: count.id },
          })
        }
      />
    </>
  );
}

function CountRow({
  workspaceId,
  count,
}: {
  workspaceId: string;
  count: StockCountSummary;
}) {
  const { t } = useTranslation();
  const { progress } = count;
  const done = count.status === "posted" || count.status === "cancelled";
  return (
    <li>
      <ListRowLink
        link={
          <Link
            to="/dashboard/workspace/$workspaceId/inventory/counts/$countId"
            params={{ workspaceId, countId: count.id }}
          />
        }
        number={count.number}
        title={count.name ?? count.site.name}
        muted={done}
        meta={
          <>
            <MetaLine
              className="max-sm:order-1"
              parts={[
                count.status === "draft"
                  ? null
                  : t("inventory:counts.progress", {
                      counted: progress.counted,
                      count: progress.lines,
                    }),
                count.status !== "draft" && progress.different
                  ? t("inventory:counts.different", {
                      count: progress.different,
                    })
                  : null,
                count.name ? count.site.name : null,
                <CompactDate
                  key="date"
                  value={count.postedAt ?? count.createdAt}
                />,
              ]}
            />
            <CountStatusBadge status={count.status} />
          </>
        }
      />
    </li>
  );
}

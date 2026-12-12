import { Plus, SearchX, Undo2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import ExportCsvButton from "@/components/app-record/export-csv-button";
import { PageActions } from "@/components/common/page-actions";
import { CustomerPicker } from "@/components/customers/customer-picker";
import { useSearchText } from "@/components/inventory/list-parts";
import {
  EmptyState,
  FILTER_SELECT,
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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type {
  ReturnListQuery,
  ReturnSummary,
} from "@/fetchers/service/returns";
import { useReturns } from "@/hooks/queries/service/use-returns";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDateMedium } from "@/lib/format";
import type { ModuleSearch, ModuleTabProps } from "@/lib/module-search";
import { ReturnFormDialog } from "./return-form-dialog";
import {
  RETURN_RECORD,
  RETURN_STATUSES,
  ReturnStatusBadge,
  returnLink,
  useReturnStatusLabels,
} from "./return-ui";

const STATUS_FILTERS = ["open", ...RETURN_STATUSES] as const;

/** The address as the API's filters. */
export function returnQuery(search: ModuleSearch): ReturnListQuery {
  const status = STATUS_FILTERS.find((value) => value === search.status);
  return {
    ...(search.q ? { q: search.q } : {}),
    ...(status ? { status } : {}),
    ...(search.customerId ? { customerId: search.customerId } : {}),
  };
}

/** What customers sent back, or may send. */
export function ReturnsTab({
  workspaceId,
  search,
  onSearchChange,
}: ModuleTabProps) {
  const { t } = useTranslation();
  const statusLabels = useReturnStatusLabels();
  const { canCreateServiceReturns, canReadCustomers } =
    useWorkspacePermission();
  const canCreate = canCreateServiceReturns();
  const query = returnQuery(search);
  const returns = useReturns(workspaceId, query);
  const [text, setText] = useSearchText(search.q, (q) => onSearchChange({ q }));
  const [creating, setCreating] = useState(false);

  const rows = returns.data?.pages.flatMap((page) => page.returns) ?? [];
  const hasAny = returns.data?.pages[0]?.hasAny ?? false;
  const clear = () => {
    setText("");
    onSearchChange({ q: "", status: "", customerId: "" });
  };

  return (
    <>
      <PageActions>
        {canCreate && (
          <HeaderAction
            icon={Plus}
            label={t("service:returns.actions.create")}
            onClick={() => setCreating(true)}
          />
        )}
      </PageActions>
      <ListToolbar
        trailing={
          rows.length > 0 ? (
            <ExportCsvButton
              workspaceId={workspaceId}
              recordType={RETURN_RECORD}
              query={query}
            />
          ) : undefined
        }
      >
        <ToolbarSearch
          value={text}
          onChange={setText}
          label={t("service:returns.list.search")}
        />
        <OptionSelect
          size="sm"
          className={FILTER_SELECT}
          label={t("service:returns.list.statusLabel")}
          noneLabel={t("service:returns.list.anyStatus")}
          value={query.status ?? null}
          onChange={(value) => onSearchChange({ status: value ?? "" })}
          options={STATUS_FILTERS.map((value) => ({
            value,
            label:
              value === "open"
                ? t("service:returns.list.open")
                : statusLabels[value],
          }))}
        />
        {canReadCustomers() && (
          <CustomerPicker
            size="sm"
            className={FILTER_SELECT}
            workspaceId={workspaceId}
            label={t("service:returns.fields.customer")}
            noneLabel={t("service:returns.list.anyCustomer")}
            value={search.customerId ?? null}
            onChange={(customerId) =>
              onSearchChange({ customerId: customerId ?? "" })
            }
          />
        )}
      </ListToolbar>

      {returns.isPending ? (
        <RowsSkeleton />
      ) : returns.isError && rows.length === 0 ? (
        <LoadError onRetry={() => void returns.refetch()} />
      ) : rows.length === 0 ? (
        hasAny ? (
          <EmptyState
            icon={<SearchX aria-hidden />}
            title={t("service:returns.list.noMatchTitle")}
            description={t("service:returns.list.noMatchDescription")}
            action={
              <Button variant="outline" size="sm" onClick={clear}>
                {t("service:returns.list.clear")}
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon={<Undo2 aria-hidden />}
            title={t("service:returns.list.emptyTitle")}
            description={t("service:returns.list.emptyDescription")}
            action={
              canCreate ? (
                <Button size="sm" onClick={() => setCreating(true)}>
                  <Plus aria-hidden />
                  {t("service:returns.actions.create")}
                </Button>
              ) : undefined
            }
          />
        )
      ) : (
        <>
          <ListRows label={t("service:tabs.returns")}>
            {rows.map((row) => (
              <li key={row.id}>
                <ReturnRow workspaceId={workspaceId} row={row} />
              </li>
            ))}
          </ListRows>
          {returns.hasNextPage && (
            <div className="flex justify-center py-3">
              <Button
                variant="outline"
                size="sm"
                loading={returns.isFetchingNextPage}
                onClick={() => void returns.fetchNextPage()}
              >
                {t("service:returns.list.more")}
              </Button>
            </div>
          )}
        </>
      )}

      {canCreate && (
        <ReturnFormDialog
          workspaceId={workspaceId}
          customerId={search.customerId}
          open={creating}
          onOpenChange={setCreating}
        />
      )}
    </>
  );
}

/** One return in a list. */
function ReturnRow({
  workspaceId,
  row,
}: {
  workspaceId: string;
  row: ReturnSummary;
}) {
  const { t, i18n } = useTranslation();
  const more = row.lineCount - 1;
  return (
    <ListRowLink
      link={returnLink(workspaceId, row.id)}
      number={row.number}
      title={row.customer.name}
      muted={row.status === "closed" || row.status === "cancelled"}
      meta={
        <>
          <MetaLine
            className="max-sm:order-1"
            parts={[
              row.firstLine && (
                <span key="line" className="max-w-56 truncate">
                  {row.firstLine}
                </span>
              ),
              more > 0 && t("service:returns.list.moreLines", { count: more }),
              formatDateMedium(row.createdAt, i18n.language),
            ]}
          />
          {row.waitingForDecision > 0 && (
            <Badge variant="warning">
              {t("service:returns.list.toDecide", {
                count: row.waitingForDecision,
              })}
            </Badge>
          )}
          <ReturnStatusBadge status={row.status} />
        </>
      }
    />
  );
}

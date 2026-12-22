import { Barcode, Megaphone, Printer, SearchX } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ReadDocumentButton } from "@/components/ai-extract/read-document";
import { PageActions } from "@/components/common/page-actions";
import { SiteFilter, useSearchText } from "@/components/inventory/list-parts";
import { StockItemPicker, stockItemCode } from "@/components/inventory/pickers";
import { useFormatQuantity } from "@/components/inventory/quantity";
import {
  EmptyState,
  FILTER_SELECT,
  HeaderAction,
  ListRowLink,
  ListRows,
  ListToolbar,
  LoadError,
  MetaLine,
  MoreActions,
  OptionSelect,
  RowsSkeleton,
  ToolbarSearch,
} from "@/components/maintenance/maintenance-common";
import { Button } from "@/components/ui/button";
import {
  exportLots,
  type LotListQuery,
  type LotSummary,
  type LotView,
} from "@/fetchers/lots/lots";
import { useLots } from "@/hooks/queries/lots/use-lots";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import type { ModuleSearch, ModuleTabProps } from "@/lib/module-search";
import { CsvButton } from "./csv-button";
import { LotLabelsDialog } from "./lot-labels";
import { LOT_STATUSES, LotStatusBadge, useLotStatusLabels } from "./lot-status";
import { ExpiryMark, lotPageLink } from "./lot-ui";
import { OpenRecallDialog } from "./open-recall-dialog";

const STOCK_VIEWS = ["all", "expiring", "expired", "used_up"] as const;

/**
 * The address as the API's filters. People who see stock start with what is
 * in stock; the others see every lot, because the API can't tell them more.
 */
export function lotQuery(
  search: ModuleSearch,
  canReadStock: boolean,
): LotListQuery {
  const status = LOT_STATUSES.find((value) => value === search.status);
  const view: LotView = canReadStock
    ? (STOCK_VIEWS.find((value) => value === search.view) ?? "in_stock")
    : "all";
  return {
    view,
    ...(search.q ? { q: search.q } : {}),
    ...(status ? { status } : {}),
    ...(search.itemId ? { itemId: search.itemId } : {}),
    ...(canReadStock && search.siteId ? { siteId: search.siteId } : {}),
    ...(canReadStock && search.binId ? { binId: search.binId } : {}),
  };
}

export function LotListTab({
  workspaceId,
  search,
  onSearchChange,
}: ModuleTabProps) {
  const { t } = useTranslation();
  const statusLabels = useLotStatusLabels();
  const { canReadStock, canRecallLots } = useWorkspacePermission();
  const stock = canReadStock();
  const query = lotQuery(search, stock);
  const lots = useLots(workspaceId, query);
  const [text, setText] = useSearchText(search.q, (q) => onSearchChange({ q }));
  const [printing, setPrinting] = useState(false);
  const [recalling, setRecalling] = useState(false);

  const rows = lots.data?.pages.flatMap((page) => page.lots) ?? [];
  const hasAny = lots.data?.pages[0]?.hasAny ?? false;
  const { view, ...narrowing } = query;
  const narrowed = Object.keys(narrowing).length > 0;
  const clear = (patch: ModuleSearch = {}) => {
    setText("");
    onSearchChange({
      q: "",
      status: "",
      view: "",
      itemId: "",
      siteId: "",
      binId: "",
      ...patch,
    });
  };

  return (
    <>
      <PageActions>
        <ReadDocumentButton workspaceId={workspaceId} kind="certificate" />
        {canRecallLots() && hasAny && (
          <HeaderAction
            icon={Megaphone}
            label={t("lots:recalls.open.action")}
            onClick={() => setRecalling(true)}
          />
        )}
        {rows.length > 0 && (
          <MoreActions
            actions={[
              {
                id: "labels",
                label: t("lots:list.labels", { count: rows.length }),
                icon: Printer,
                onSelect: () => setPrinting(true),
              },
            ]}
          />
        )}
      </PageActions>
      <ListToolbar
        trailing={
          rows.length > 0 ? (
            <CsvButton
              name="lots"
              download={() => exportLots(workspaceId, query)}
            />
          ) : undefined
        }
      >
        <ToolbarSearch
          value={text}
          onChange={setText}
          label={t("lots:list.search")}
        />
        {stock && (
          <OptionSelect
            size="sm"
            className={FILTER_SELECT}
            label={t("lots:list.view.label")}
            noneLabel={t("lots:list.view.in_stock")}
            value={view === "in_stock" ? null : (view ?? null)}
            onChange={(value) => onSearchChange({ view: value ?? "" })}
            options={[
              { value: "expiring", label: t("lots:list.view.expiring") },
              { value: "expired", label: t("lots:list.view.expired") },
              { value: "used_up", label: t("lots:list.view.used_up") },
              { value: "all", label: t("lots:list.view.all") },
            ]}
          />
        )}
        <OptionSelect
          size="sm"
          className={FILTER_SELECT}
          label={t("lots:list.statusLabel")}
          noneLabel={t("lots:list.anyStatus")}
          value={query.status ?? null}
          onChange={(value) => onSearchChange({ status: value ?? "" })}
          options={LOT_STATUSES.map((value) => ({
            value,
            label: statusLabels[value],
          }))}
        />
        {stock && (
          <>
            <StockItemPicker
              size="sm"
              className="w-40 sm:w-48"
              workspaceId={workspaceId}
              label={t("lots:list.item")}
              noneLabel={t("lots:list.anyItem")}
              value={search.itemId ?? null}
              onChange={(itemId) => onSearchChange({ itemId: itemId ?? "" })}
            />
            <SiteFilter
              workspaceId={workspaceId}
              value={search.siteId}
              onChange={(siteId) => onSearchChange({ siteId, binId: "" })}
            />
          </>
        )}
      </ListToolbar>

      {lots.isPending ? (
        <RowsSkeleton />
      ) : lots.isError && rows.length === 0 ? (
        <LoadError onRetry={() => void lots.refetch()} />
      ) : rows.length === 0 ? (
        !hasAny ? (
          <EmptyState
            icon={<Barcode aria-hidden />}
            title={t("lots:list.emptyTitle")}
            description={t("lots:list.emptyDescription")}
          />
        ) : (
          <EmptyState
            icon={<SearchX aria-hidden />}
            title={t("lots:list.noMatchTitle")}
            description={
              view === "all"
                ? t("lots:list.noMatchDescription")
                : t("lots:list.noMatchInView")
            }
            action={
              <div className="flex flex-wrap justify-center gap-2">
                {view !== "all" && stock && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => onSearchChange({ view: "all" })}
                  >
                    {t("lots:list.lookInAll")}
                  </Button>
                )}
                {narrowed && (
                  <Button variant="outline" size="sm" onClick={() => clear()}>
                    {t("lots:list.clear")}
                  </Button>
                )}
              </div>
            }
          />
        )
      ) : (
        <>
          <ListRows label={t("lots:tabs.lots")}>
            {rows.map((lot) => (
              <li key={lot.id}>
                <LotRow workspaceId={workspaceId} lot={lot} />
              </li>
            ))}
          </ListRows>
          {lots.hasNextPage && (
            <div className="flex justify-center py-3">
              <Button
                variant="outline"
                size="sm"
                loading={lots.isFetchingNextPage}
                onClick={() => void lots.fetchNextPage()}
              >
                {t("lots:list.more")}
              </Button>
            </div>
          )}
        </>
      )}

      <LotLabelsDialog
        workspaceId={workspaceId}
        lots={rows}
        open={printing}
        onOpenChange={setPrinting}
      />
      <OpenRecallDialog
        workspaceId={workspaceId}
        open={recalling}
        onOpenChange={setRecalling}
      />
    </>
  );
}

function LotRow({
  workspaceId,
  lot,
}: {
  workspaceId: string;
  lot: LotSummary;
}) {
  const format = useFormatQuantity();
  const { t } = useTranslation();
  return (
    <ListRowLink
      link={lotPageLink(workspaceId, lot.id)}
      number={lot.number}
      title={lot.item.name}
      muted={lot.onHand !== null && /^[0.]+$/.test(lot.onHand)}
      meta={
        <>
          <MetaLine
            className="max-sm:order-1"
            parts={[
              stockItemCode(lot.item),
              lot.supplierLot &&
                t("lots:list.supplierLot", { number: lot.supplierLot }),
              lot.expiresOn && <ExpiryMark key="expiry" lot={lot} />,
            ]}
          />
          {lot.status !== "available" && <LotStatusBadge status={lot.status} />}
          {lot.onHand !== null && (
            <span className="font-medium text-[13px] tabular-nums sm:min-w-20 sm:text-right">
              {format(lot.onHand, lot.item.unitCode)}
            </span>
          )}
        </>
      }
    />
  );
}

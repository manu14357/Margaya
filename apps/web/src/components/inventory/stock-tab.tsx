import { Link } from "@tanstack/react-router";
import {
  ArrowLeftRight,
  Boxes,
  Plus,
  QrCode,
  SlidersHorizontal,
  Upload,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import ExportCsvButton from "@/components/app-record/export-csv-button";
import { PageActions } from "@/components/common/page-actions";
import { ItemLabelsDialog } from "@/components/items/item-labels-dialog";
import {
  EmptyState,
  HeaderAction,
  ListRowLink,
  ListToolbar,
  MetaLine,
  type MoreAction,
  MoreActions,
  OptionSelect,
  ToolbarSearch,
} from "@/components/maintenance/maintenance-common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type {
  StockQuery,
  StockRow,
  StockSupply,
} from "@/fetchers/inventory/stock";
import {
  useStockList,
  useStockSupply,
} from "@/hooks/queries/inventory/use-stock";
import { useItemCategories } from "@/hooks/queries/item/use-items";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import type { ModuleTabProps } from "@/lib/module-search";
import { DocumentFormDialog } from "./document-form-dialog";
import { PagedList, SiteFilter, useSearchText } from "./list-parts";
import { OpeningImportDialog } from "./opening-import-dialog";
import { stockItemCode } from "./pickers";
import { useFormatQuantity } from "./quantity";
import { AdjustStockDialog, MoveStockDialog } from "./stock-dialogs";

const VIEWS = [
  "in_stock",
  "below",
  "negative",
  "all",
] as const satisfies readonly NonNullable<StockQuery["view"]>[];

/** Every item kept in stock, with what is on hand and what of it is available. */
export function StockTab({
  workspaceId,
  search,
  onSearchChange,
}: ModuleTabProps) {
  const { t } = useTranslation();
  const { canMoveStock, canAdjustStock, canReadItems } =
    useWorkspacePermission();
  const mayMove = canMoveStock();
  const mayAdjust = canAdjustStock();
  const [dialog, setDialog] = useState<
    "receive" | "move" | "adjust" | "import" | "labels" | null
  >(null);
  const [text, setText] = useSearchText(search.q, (q) => onSearchChange({ q }));
  const view = VIEWS.find((known) => known === search.view) ?? "in_stock";
  const categories = useItemCategories(workspaceId);
  const filters = {
    q: search.q,
    siteId: search.siteId,
    categoryId: search.categoryId,
    view,
  };
  const stock = useStockList(workspaceId, filters);
  const rows = stock.data?.pages.flatMap((page) => page.items) ?? [];
  const supply = useStockSupply(
    workspaceId,
    rows.map((item) => item.id),
    search.siteId,
  );
  const filtered = Boolean(
    search.q || search.siteId || search.categoryId || search.view,
  );
  const viewLabels: Record<(typeof VIEWS)[number], string> = {
    in_stock: t("inventory:stock.views.in_stock"),
    below: t("inventory:stock.views.below"),
    negative: t("inventory:stock.views.negative"),
    all: t("inventory:stock.views.all"),
  };

  const more: MoreAction[] = [
    ...(mayMove
      ? [
          {
            id: "move",
            label: t("inventory:documents.move.title"),
            icon: ArrowLeftRight,
            onSelect: () => setDialog("move"),
          },
        ]
      : []),
    ...(mayAdjust
      ? [
          {
            id: "adjust",
            label: t("inventory:documents.adjust.title"),
            icon: SlidersHorizontal,
            onSelect: () => setDialog("adjust"),
          },
          {
            id: "import",
            label: t("inventory:stock.import.title"),
            icon: Upload,
            onSelect: () => setDialog("import"),
          },
        ]
      : []),
    ...(canReadItems() && rows.length > 0
      ? [
          {
            id: "labels",
            label: t("inventory:stock.printLabels"),
            icon: QrCode,
            onSelect: () => setDialog("labels"),
          },
        ]
      : []),
  ];

  const toggle = (name: NonNullable<typeof dialog>) => (open: boolean) =>
    setDialog(open ? name : null);

  return (
    <>
      <PageActions>
        {mayMove && (
          <HeaderAction
            icon={Plus}
            label={t("inventory:stock.receive")}
            onClick={() => setDialog("receive")}
          />
        )}
        <MoreActions actions={more} />
      </PageActions>
      <ListToolbar
        trailing={
          rows.length > 0 ? (
            <ExportCsvButton
              workspaceId={workspaceId}
              recordType="inventory_stock"
              query={filters}
            />
          ) : undefined
        }
      >
        <ToolbarSearch
          value={text}
          onChange={setText}
          label={t("inventory:stock.search")}
        />
        <OptionSelect
          size="sm"
          label={t("inventory:stock.filterView")}
          value={view}
          options={VIEWS.map((value) => ({ value, label: viewLabels[value] }))}
          onChange={(next) =>
            onSearchChange({ view: next === "in_stock" ? "" : (next ?? "") })
          }
        />
        <SiteFilter
          workspaceId={workspaceId}
          value={search.siteId}
          onChange={(siteId) => onSearchChange({ siteId })}
        />
        {((categories.data?.categories.length ?? 0) > 0 ||
          search.categoryId) && (
          <OptionSelect
            size="sm"
            label={t("inventory:stock.filterCategory")}
            value={search.categoryId ?? null}
            noneLabel={t("inventory:stock.categoryAll")}
            options={(categories.data?.categories ?? []).map((category) => ({
              value: category.id,
              label: category.name,
            }))}
            onChange={(next) => onSearchChange({ categoryId: next ?? "" })}
          />
        )}
      </ListToolbar>
      <PagedList
        query={stock}
        rows={(page) => page.items}
        label={t("inventory:tabs.stock")}
        row={(item) => (
          <StockListRow
            key={item.id}
            workspaceId={workspaceId}
            item={item}
            supply={supply.get(item.id)}
          />
        )}
        filtered={filtered}
        onClear={() => {
          setText("");
          onSearchChange({ q: "", siteId: "", categoryId: "", view: "" });
        }}
        empty={
          <EmptyState
            icon={<Boxes aria-hidden />}
            title={t("inventory:stock.emptyTitle")}
            description={t("inventory:stock.emptyDescription")}
            action={
              <div className="flex flex-wrap justify-center gap-2">
                {mayAdjust && (
                  <Button size="sm" onClick={() => setDialog("import")}>
                    <Upload aria-hidden />
                    {t("inventory:stock.import.title")}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => onSearchChange({ view: "all" })}
                >
                  {t("inventory:stock.showAll")}
                </Button>
              </div>
            }
          />
        }
      />
      <DocumentFormDialog
        workspaceId={workspaceId}
        open={dialog === "receive"}
        onOpenChange={toggle("receive")}
        defaultKind="receipt"
        defaultSiteId={search.siteId}
        onSaved={() => setDialog(null)}
      />
      <MoveStockDialog
        workspaceId={workspaceId}
        open={dialog === "move"}
        onOpenChange={toggle("move")}
        defaults={{ siteId: search.siteId }}
      />
      <AdjustStockDialog
        workspaceId={workspaceId}
        open={dialog === "adjust"}
        onOpenChange={toggle("adjust")}
        defaults={{ siteId: search.siteId }}
      />
      <OpeningImportDialog
        workspaceId={workspaceId}
        open={dialog === "import"}
        onOpenChange={toggle("import")}
      />
      <ItemLabelsDialog
        workspaceId={workspaceId}
        items={rows}
        open={dialog === "labels"}
        onOpenChange={toggle("labels")}
      />
    </>
  );
}

/** Above this the exact number of days says nothing more. */
const LONG_COVER_DAYS = 365;

/** The supply and demand parts of a row: only figures there are. */
export function useSupplyParts() {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  const some = (value: string | null | undefined): value is string =>
    value !== null && value !== undefined && Number(value) > 0;
  return (supply: StockSupply | undefined) =>
    supply
      ? [
          // The use per day is on the item's own Stock tab.
          supply.daysOfCover !== null &&
            (supply.daysOfCover > LONG_COVER_DAYS
              ? t("inventory:stock.supply.coverYear")
              : t("inventory:stock.supply.cover", {
                  count: supply.daysOfCover,
                })),
          some(supply.onOrder) &&
            t("inventory:stock.supply.onOrder", {
              quantity: format(supply.onOrder),
            }),
          some(supply.onWorkOrders) &&
            t("inventory:stock.supply.onWorkOrders", {
              quantity: format(supply.onWorkOrders),
            }),
          some(supply.onSalesOrders) &&
            t("inventory:stock.supply.onSalesOrders", {
              quantity: format(supply.onSalesOrders),
            }),
          some(supply.forecast) &&
            t("inventory:stock.supply.forecast", {
              quantity: format(supply.forecast),
            }),
        ]
      : [];
}

function StockListRow({
  workspaceId,
  item,
  supply,
}: {
  workspaceId: string;
  item: StockRow;
  /** Use, cover and orders; each order figure only with its right. */
  supply?: StockSupply;
}) {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  const supplyParts = useSupplyParts();
  const below = item.belowSites.length > 0;
  return (
    <li>
      <ListRowLink
        link={
          <Link
            to="/dashboard/workspace/$workspaceId/items/item/$itemId"
            params={{ workspaceId, itemId: item.id }}
            search={{ view: "stock" }}
          />
        }
        number={stockItemCode(item)}
        title={item.name}
        meta={
          <>
            {item.negative && (
              <Badge variant="error">{t("inventory:stock.negative")}</Badge>
            )}
            {below && (
              <Badge
                variant="warning"
                title={item.belowSites.map((site) => site.name).join(", ")}
              >
                {t("inventory:stock.below")}
              </Badge>
            )}
            <MetaLine
              parts={[
                item.category?.name,
                item.siteCount > 1 &&
                  t("inventory:stock.siteCount", { count: item.siteCount }),
                item.minQuantity !== null &&
                  t("inventory:stock.minimum", {
                    quantity: format(item.minQuantity),
                  }),
                item.available !== item.onHand &&
                  t("inventory:stock.availableOf", {
                    quantity: format(item.available),
                  }),
                // Past its expiry date: not available, shown apart.
                Number(item.expired) > 0 &&
                  t("inventory:stock.expiredOf", {
                    quantity: format(item.expired),
                  }),
                ...supplyParts(supply),
              ]}
            />
            <span className="font-medium text-[13px] tabular-nums sm:min-w-20 sm:text-right">
              {format(item.onHand, item.unit.code)}
            </span>
          </>
        }
      />
    </li>
  );
}

import { useNavigate } from "@tanstack/react-router";
import { ClipboardList, Download, Plus, SearchX } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { PageActions } from "@/components/common/page-actions";
import {
  EmptyState,
  FILTER_DATE,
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
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  ORDERS_PAGE,
  type OrderListQuery,
  type OrderSort,
  type OrderSummary,
} from "@/fetchers/purchasing/orders";
import { useExportOrders } from "@/hooks/mutations/purchasing/use-order-mutations";
import { useOrders } from "@/hooks/queries/purchasing/use-orders";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import type { ModuleSearch, ModuleTabProps } from "@/lib/module-search";
import { toast } from "@/lib/toast";
import { OrderCreateDialog } from "./order-create-dialog";
import {
  DueDay,
  ORDER_STATUSES,
  OrderStatusBadge,
  useOrderStatusLabels,
} from "./order-ui";
import { Money } from "./price";
import { ListPager, orderLink } from "./quote-ui";
import { SupplierPicker } from "./supplier-picker";

const ANY = "all";
const SORTS = [
  "-created",
  "due",
  "-orderDate",
  "supplier",
  "-number",
] as const satisfies readonly OrderSort[];

/** The address as the API's filters; open orders unless it says otherwise. */
export function orderFilters(search: ModuleSearch) {
  const chosen = (search.status ?? "")
    .split(",")
    .filter((value) =>
      ["open", "late", ...ORDER_STATUSES].includes(
        value as (typeof ORDER_STATUSES)[number],
      ),
    );
  return {
    ...(search.q ? { q: search.q } : {}),
    ...(chosen.length > 0 ? { status: chosen.join(",") } : {}),
    ...(search.supplierId ? { supplierId: search.supplierId } : {}),
    ...(search.itemId ? { itemId: search.itemId } : {}),
    ...(search.projectId ? { projectId: search.projectId } : {}),
    ...(search.siteId ? { siteId: search.siteId } : {}),
    ...(search.from ? { from: search.from } : {}),
    ...(search.to ? { to: search.to } : {}),
  };
}

const pageOf = (search: ModuleSearch) =>
  Math.max(1, Math.floor(Number(search.page)) || 1);

export function OrdersTab({
  workspaceId,
  search,
  onSearchChange,
}: ModuleTabProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const labels = useOrderStatusLabels();
  const { canCreatePurchaseOrders, canReadSuppliers } =
    useWorkspacePermission();
  // A new order needs its supplier looked up.
  const canCreate = canCreatePurchaseOrders() && canReadSuppliers();
  const [creating, setCreating] = useState(false);
  const exportList = useExportOrders(workspaceId);
  const [text, setText] = useState(search.q ?? "");

  // The box is local while typing; the address follows a moment later.
  useEffect(() => setText(search.q ?? ""), [search.q]);
  useEffect(() => {
    const q = text.trim();
    if (q === (search.q ?? "")) return;
    const timer = setTimeout(() => onSearchChange({ q, page: "" }), 250);
    return () => clearTimeout(timer);
  }, [text, search.q, onSearchChange]);

  const filters = orderFilters(search);
  const page = pageOf(search);
  const sort = SORTS.find((value) => value === search.sort) ?? "-created";
  const query: OrderListQuery = {
    ...filters,
    sort,
    limit: String(ORDERS_PAGE),
    offset: String((page - 1) * ORDERS_PAGE),
  };
  const list = useOrders(workspaceId, query);
  const orders = list.data?.orders ?? [];
  const total = list.data?.total ?? 0;
  const filtered = Object.keys(filters).length > 0;
  const change = (patch: ModuleSearch) =>
    onSearchChange({ ...patch, page: "" });
  const clear = () => {
    setText("");
    change({
      q: "",
      status: "",
      supplierId: "",
      itemId: "",
      projectId: "",
      siteId: "",
      from: "",
      to: "",
    });
  };

  return (
    <>
      <PageActions>
        {canCreate && (
          <HeaderAction
            icon={Plus}
            label={t("purchasing:orders.new")}
            onClick={() => setCreating(true)}
          />
        )}
      </PageActions>
      <ListToolbar
        trailing={
          <Button
            variant="outline"
            size="sm"
            className="h-7.5 text-xs sm:h-7.5 sm:text-xs"
            title={t("purchasing:orders.list.export")}
            loading={exportList.isPending}
            onClick={() =>
              exportList.mutate(filters, {
                onSuccess: ({ truncated }) => {
                  if (truncated) {
                    toast.warning(t("purchasing:orders.toast.exportCut"));
                  }
                },
                onError: () =>
                  toast.error(t("purchasing:orders.toast.exportFailed")),
              })
            }
          >
            <Download aria-hidden />
            <span className="max-sm:sr-only">
              {t("purchasing:orders.list.export")}
            </span>
          </Button>
        }
      >
        <ToolbarSearch
          value={text}
          onChange={setText}
          label={t("purchasing:orders.list.search")}
        />
        <OptionSelect
          size="sm"
          className={FILTER_SELECT}
          label={t("purchasing:orders.fields.status")}
          noneLabel={t("purchasing:orders.list.anyStatus")}
          value={filters.status ?? null}
          onChange={(value) => change({ status: value ?? "" })}
          options={[
            { value: "open", label: t("purchasing:orders.list.open") },
            { value: "late", label: t("purchasing:orders.list.late") },
            ...ORDER_STATUSES.map((value) => ({ value, label: labels[value] })),
          ]}
        />
        {canReadSuppliers() && (
          <SupplierPicker
            size="sm"
            className={FILTER_SELECT}
            workspaceId={workspaceId}
            label={t("purchasing:orders.fields.supplier")}
            noneLabel={t("purchasing:orders.list.anySupplier")}
            value={search.supplierId ?? null}
            onChange={(supplierId) => change({ supplierId: supplierId ?? "" })}
          />
        )}
        <span className="flex items-center gap-1.5 text-muted-foreground text-xs">
          <span aria-hidden>{t("purchasing:orders.list.dateFrom")}</span>
          <Input
            type="date"
            className={FILTER_DATE}
            aria-label={t("purchasing:orders.list.from")}
            title={t("purchasing:orders.list.from")}
            max={search.to}
            value={search.from ?? ""}
            onChange={(event) => change({ from: event.target.value })}
          />
        </span>
        <span className="flex items-center gap-1.5 text-muted-foreground text-xs">
          <span aria-hidden>{t("purchasing:orders.list.dateTo")}</span>
          <Input
            type="date"
            className={FILTER_DATE}
            aria-label={t("purchasing:orders.list.to")}
            title={t("purchasing:orders.list.to")}
            min={search.from}
            value={search.to ?? ""}
            onChange={(event) => change({ to: event.target.value })}
          />
        </span>
        <OptionSelect
          size="sm"
          className={FILTER_SELECT}
          label={t("purchasing:orders.list.sort")}
          value={sort}
          onChange={(value) =>
            change({ sort: !value || value === ANY ? "" : value })
          }
          options={[
            {
              value: "-created",
              label: t("purchasing:orders.list.sortNewest"),
            },
            { value: "due", label: t("purchasing:orders.list.sortDue") },
            {
              value: "-orderDate",
              label: t("purchasing:orders.list.sortOrderDate"),
            },
            {
              value: "supplier",
              label: t("purchasing:orders.list.sortSupplier"),
            },
            { value: "-number", label: t("purchasing:orders.list.sortNumber") },
          ]}
        />
      </ListToolbar>

      {list.isPending ? (
        <RowsSkeleton />
      ) : list.isError ? (
        <LoadError onRetry={() => void list.refetch()} />
      ) : orders.length === 0 ? (
        filtered || page > 1 ? (
          <EmptyState
            icon={<SearchX aria-hidden />}
            title={t("purchasing:orders.list.noMatchTitle")}
            description={t("purchasing:orders.list.noMatchDescription")}
            action={
              <Button variant="outline" size="sm" onClick={clear}>
                {t("purchasing:orders.list.clear")}
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon={<ClipboardList aria-hidden />}
            title={t("purchasing:orders.list.emptyTitle")}
            description={t("purchasing:orders.list.emptyDescription")}
            action={
              canCreate ? (
                <Button size="sm" onClick={() => setCreating(true)}>
                  <Plus aria-hidden />
                  {t("purchasing:orders.new")}
                </Button>
              ) : undefined
            }
          />
        )
      ) : (
        <>
          <ListRows label={t("purchasing:tabs.orders")}>
            {orders.map((order) => (
              <li key={order.id}>
                <OrderRow workspaceId={workspaceId} order={order} />
              </li>
            ))}
          </ListRows>
          <ListPager
            page={page}
            total={total}
            pageSize={ORDERS_PAGE}
            onPage={(next) =>
              onSearchChange({ page: next === 1 ? "" : String(next) })
            }
          />
        </>
      )}

      {canCreate && (
        <OrderCreateDialog
          workspaceId={workspaceId}
          supplierId={search.supplierId}
          open={creating}
          onOpenChange={setCreating}
          onCreated={(order) =>
            void navigate({
              to: "/dashboard/workspace/$workspaceId/purchasing/orders/$orderId",
              params: { workspaceId, orderId: order.id },
            })
          }
        />
      )}
    </>
  );
}

function OrderRow({
  workspaceId,
  order,
}: {
  workspaceId: string;
  order: OrderSummary;
}) {
  const { t } = useTranslation();
  const done = order.status === "closed" || order.status === "cancelled";
  const receiving =
    order.status === "partially_received" && order.lineCount > 0;
  return (
    <ListRowLink
      link={orderLink(workspaceId, order.id)}
      number={order.number}
      title={order.supplier.name}
      muted={done}
      meta={
        <>
          <MetaLine
            className="max-sm:order-1"
            parts={[
              done || !order.dueDate ? null : (
                <DueDay key="due" dueDate={order.dueDate} late={order.late} />
              ),
              receiving
                ? t("purchasing:orders.list.linesDone", {
                    done: order.completeLineCount,
                    count: order.lineCount,
                  })
                : t("purchasing:orders.list.lines", { count: order.lineCount }),
              order.project?.name,
            ]}
          />
          <Money
            value={order.total}
            currency={order.currency}
            className="font-medium text-xs max-sm:order-1 sm:w-28 sm:text-end"
          />
          <OrderStatusBadge order={order} />
        </>
      }
    />
  );
}

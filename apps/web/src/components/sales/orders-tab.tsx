import { useNavigate } from "@tanstack/react-router";
import { ClipboardList, Download, Plus, SearchX } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ReadDocumentButton } from "@/components/ai-extract/read-document";
import { PageActions } from "@/components/common/page-actions";
import { CustomerPicker } from "@/components/customers/customer-picker";
import {
  type BulkFieldOption,
  BulkUpdateDialog,
} from "@/components/list-toolkit/bulk-update-dialog";
import {
  type ListToolkit,
  ListToolkitMenus,
  SelectionBar,
  ToolkitRow,
  useListToolkit,
  useRowSelection,
} from "@/components/list-toolkit/list-toolkit";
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
import { ListPager } from "@/components/purchasing/quote-ui";
import { ImportOpenOrdersButton } from "@/components/record-import/open-order-import";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  SALES_ORDERS_PAGE,
  type SalesOrderSort,
  type SalesOrderSummary,
} from "@/fetchers/sales/orders";
import { useExportSalesOrders } from "@/hooks/mutations/sales/use-sales-order-mutations";
import {
  salesOrderKeys,
  useSalesOrders,
} from "@/hooks/queries/sales/use-sales-orders";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import type { ModuleSearch, ModuleTabProps } from "@/lib/module-search";
import { toast } from "@/lib/toast";
import { SalesMoney } from "./money";
import { SalesOrderCreateDialog } from "./order-create-dialog";
import { ORDER_STATUSES, PromisedDay, salesOrderLink } from "./order-ui";
import { SalesOrderStatusBadge, useSalesOrderStatusLabels } from "./status";

const SORTS = [
  "-created",
  "due",
  "-orderDate",
  "customer",
  "number",
] as const satisfies readonly SalesOrderSort[];
// What a saved view keeps: the filters, search and sort in the address.
const VIEW_KEYS = ["q", "status", "customerId", "from", "to", "sort"];
const STATUS_CHOICES = [
  "to_ship",
  "late",
  "to_invoice",
  ...ORDER_STATUSES,
] as const;

/** The address as the API's filters. */
export function orderFilters(search: ModuleSearch) {
  const status = STATUS_CHOICES.find((value) => value === search.status);
  return {
    ...(search.q ? { q: search.q } : {}),
    ...(status ? { status } : {}),
    ...(search.customerId ? { customerId: search.customerId } : {}),
    ...(search.from ? { from: search.from } : {}),
    ...(search.to ? { to: search.to } : {}),
  };
}

/** Every sales order, with what is late in red. */
export function OrdersTab({
  workspaceId,
  search,
  onSearchChange,
}: ModuleTabProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const labels = useSalesOrderStatusLabels();
  const { canCreateSalesOrders, canReadCustomers, canUpdateSalesOrders } =
    useWorkspacePermission();
  const canBulk = canUpdateSalesOrders();
  const [bulkOpen, setBulkOpen] = useState(false);
  // An order starts with a customer, so they must be seen to choose one.
  const canCreate = canCreateSalesOrders() && canReadCustomers();
  const [creating, setCreating] = useState(false);
  const exportList = useExportSalesOrders(workspaceId);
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
  const page = Math.max(1, Math.floor(Number(search.page)) || 1);
  const sort = SORTS.find((value) => value === search.sort) ?? "-created";
  const list = useSalesOrders(workspaceId, {
    ...filters,
    sort,
    limit: String(SALES_ORDERS_PAGE),
    offset: String((page - 1) * SALES_ORDERS_PAGE),
  });
  const orders = list.data?.orders ?? [];
  const filtered = Object.keys(filters).length > 0;
  const toolkit = useListToolkit({
    workspaceId,
    list: "sales-orders",
    keys: VIEW_KEYS,
    address: search,
    onApply: onSearchChange,
    columns: [
      { id: "reference", label: t("sales:orders.fields.customerPo") },
      { id: "lines", label: t("records:listTools.col.lines") },
      { id: "due", label: t("records:listTools.col.due") },
      { id: "total", label: t("records:listTools.col.total") },
      { id: "status", label: t("records:listTools.col.status") },
    ],
  });
  const selection = useRowSelection(
    orders.map((order) => order.id),
    JSON.stringify([filters, sort, page]),
  );
  const bulkFields: BulkFieldOption[] = [
    {
      name: "ownerId",
      label: t("sales:orders.fields.owner"),
      kind: "member",
      clearable: true,
    },
    {
      name: "promisedDate",
      label: t("sales:orders.fields.promisedDate"),
      kind: "day",
      clearable: true,
    },
  ];
  const change = (patch: ModuleSearch) =>
    onSearchChange({ ...patch, page: "" });
  const clear = () => {
    setText("");
    change({ q: "", status: "", customerId: "", from: "", to: "" });
  };

  return (
    <>
      <PageActions>
        <ReadDocumentButton workspaceId={workspaceId} kind="customer_order" />
        {canCreate && (
          <HeaderAction
            icon={Plus}
            label={t("sales:orders.new")}
            onClick={() => setCreating(true)}
          />
        )}
      </PageActions>
      <ListToolbar
        trailing={
          <>
            <ListToolkitMenus toolkit={toolkit} />
            <ImportOpenOrdersButton workspaceId={workspaceId} kind="sales" />
            <Button
              variant="outline"
              size="sm"
              className="h-7.5 text-xs sm:h-7.5 sm:text-xs"
              title={t("sales:orders.list.export")}
              loading={exportList.isPending}
              onClick={() =>
                exportList.mutate(filters, {
                  onSuccess: ({ truncated }) => {
                    if (truncated) {
                      toast.warning(t("sales:orders.toast.exportCut"));
                    }
                  },
                  onError: () =>
                    toast.error(t("sales:orders.toast.exportFailed")),
                })
              }
            >
              <Download aria-hidden />
              <span className="max-sm:sr-only">
                {t("sales:orders.list.export")}
              </span>
            </Button>
          </>
        }
      >
        <ToolbarSearch
          value={text}
          onChange={setText}
          label={t("sales:orders.list.search")}
        />
        <OptionSelect
          size="sm"
          className={FILTER_SELECT}
          label={t("sales:orders.fields.status")}
          noneLabel={t("sales:orders.list.anyStatus")}
          value={filters.status ?? null}
          onChange={(value) => change({ status: value ?? "" })}
          options={STATUS_CHOICES.map((value) => ({
            value,
            label:
              value === "to_ship"
                ? t("sales:orders.list.toShip")
                : value === "late"
                  ? t("sales:orders.list.late")
                  : value === "to_invoice"
                    ? t("sales:orders.list.toInvoice")
                    : labels[value],
          }))}
        />
        {canReadCustomers() && (
          <CustomerPicker
            size="sm"
            className={FILTER_SELECT}
            workspaceId={workspaceId}
            label={t("sales:orders.fields.customer")}
            noneLabel={t("sales:orders.list.anyCustomer")}
            value={search.customerId ?? null}
            onChange={(customerId) => change({ customerId: customerId ?? "" })}
          />
        )}
        <span className="flex items-center gap-1.5 text-muted-foreground text-xs">
          <span aria-hidden>{t("sales:orders.list.dateFrom")}</span>
          <Input
            type="date"
            className={FILTER_DATE}
            aria-label={t("sales:orders.list.from")}
            title={t("sales:orders.list.from")}
            max={search.to}
            value={search.from ?? ""}
            onChange={(event) => change({ from: event.target.value })}
          />
        </span>
        <span className="flex items-center gap-1.5 text-muted-foreground text-xs">
          <span aria-hidden>{t("sales:orders.list.dateTo")}</span>
          <Input
            type="date"
            className={FILTER_DATE}
            aria-label={t("sales:orders.list.to")}
            title={t("sales:orders.list.to")}
            min={search.from}
            value={search.to ?? ""}
            onChange={(event) => change({ to: event.target.value })}
          />
        </span>
        <OptionSelect
          size="sm"
          className={FILTER_SELECT}
          label={t("sales:orders.list.sort")}
          value={sort}
          onChange={(value) => change({ sort: value ?? "" })}
          options={[
            { value: "-created", label: t("sales:orders.list.sortNewest") },
            { value: "due", label: t("sales:orders.list.sortDue") },
            {
              value: "-orderDate",
              label: t("sales:orders.list.sortOrderDate"),
            },
            { value: "customer", label: t("sales:orders.list.sortCustomer") },
            { value: "number", label: t("sales:orders.list.sortNumber") },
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
            title={t("sales:orders.list.noMatchTitle")}
            description={t("sales:orders.list.noMatchDescription")}
            action={
              <Button variant="outline" size="sm" onClick={clear}>
                {t("sales:orders.list.clear")}
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon={<ClipboardList aria-hidden />}
            title={t("sales:orders.list.emptyTitle")}
            description={t("sales:orders.list.emptyDescription")}
            action={
              canCreate ? (
                <Button size="sm" onClick={() => setCreating(true)}>
                  <Plus aria-hidden />
                  {t("sales:orders.new")}
                </Button>
              ) : undefined
            }
          />
        )
      ) : (
        <>
          {canBulk && (
            <SelectionBar
              selection={selection}
              rowCount={orders.length}
              onBulk={() => setBulkOpen(true)}
            />
          )}
          <ListRows label={t("sales:tabs.orders")}>
            {orders.map((order) => (
              <ToolkitRow
                key={order.id}
                selection={canBulk ? selection : null}
                id={order.id}
                label={t("records:listTools.selectRow", { name: order.number })}
              >
                <OrderRow
                  workspaceId={workspaceId}
                  order={order}
                  toolkit={toolkit}
                />
              </ToolkitRow>
            ))}
          </ListRows>
          <ListPager
            page={page}
            total={list.data.total}
            pageSize={SALES_ORDERS_PAGE}
            onPage={(next) =>
              onSearchChange({ page: next === 1 ? "" : String(next) })
            }
          />
        </>
      )}

      {bulkOpen && (
        <BulkUpdateDialog
          workspaceId={workspaceId}
          list="sales-orders"
          fields={bulkFields}
          rows={orders
            .filter((order) => selection.isChosen(order.id))
            .map((order) => ({
              id: order.id,
              label: `${order.number} · ${order.customer.name}`,
            }))}
          invalidate={salesOrderKeys.all(workspaceId)}
          onOpenChange={setBulkOpen}
          onDone={selection.clear}
        />
      )}

      {canCreate && (
        <SalesOrderCreateDialog
          workspaceId={workspaceId}
          customerId={search.customerId}
          open={creating}
          onOpenChange={setCreating}
          onCreated={({ id }) =>
            void navigate({
              to: "/dashboard/workspace/$workspaceId/sales/orders/$orderId",
              params: { workspaceId, orderId: id },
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
  toolkit,
}: {
  workspaceId: string;
  order: SalesOrderSummary;
  toolkit: ListToolkit;
}) {
  const { t } = useTranslation();
  const show = toolkit.visible;
  const over = order.status === "closed" || order.status === "cancelled";
  return (
    <ListRowLink
      link={salesOrderLink(workspaceId, order.id)}
      number={order.number}
      title={order.customer.name}
      muted={over}
      meta={
        <>
          <MetaLine
            className="max-sm:order-1"
            parts={[
              show("reference") ? order.customerPo : null,
              !show("lines")
                ? null
                : order.status === "partly_shipped"
                  ? t("sales:orders.list.linesShipped", {
                      count: order.lineCount,
                      done: order.shippedLineCount,
                    })
                  : t("sales:orders.list.lines", { count: order.lineCount }),
              over || !show("due") ? null : (
                <PromisedDay key="due" date={order.dueDate} late={order.late} />
              ),
            ]}
          />
          {show("total") && (
            <SalesMoney
              value={order.total}
              currency={order.currency}
              className="font-medium text-xs max-sm:order-1 sm:w-28 sm:text-end"
            />
          )}
          {show("status") && (
            <SalesOrderStatusBadge
              status={order.status}
              className="sm:min-w-28 sm:justify-start"
            />
          )}
        </>
      }
    />
  );
}

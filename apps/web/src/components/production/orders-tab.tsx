import { useNavigate } from "@tanstack/react-router";
import { CheckCheck, ClipboardList, Plus, SearchX } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import ExportCsvButton from "@/components/app-record/export-csv-button";
import { PageActions } from "@/components/common/page-actions";
import { SitePicker } from "@/components/inventory/pickers";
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
  FILTER_SELECT,
  HeaderAction,
  ListRowLink,
  ListRows,
  ListToolbar,
  LoadError,
  MoreActions,
  OptionSelect,
  RowsSkeleton,
  ToolbarSearch,
} from "@/components/maintenance/maintenance-common";
import { ImportOpenOrdersButton } from "@/components/record-import/open-order-import";
import { Button } from "@/components/ui/button";
import type {
  WorkOrderQuery,
  WorkOrderSummary,
} from "@/fetchers/production/work-orders";
import {
  useWorkOrderList,
  workOrderKeys,
} from "@/hooks/queries/production/use-work-orders";
import useGetProjects from "@/hooks/queries/project/use-get-projects";
import { useSites } from "@/hooks/queries/site/use-sites";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import type { ModuleSearch, ModuleTabProps } from "@/lib/module-search";
import { BulkReleaseDialog } from "./bulk-release-dialog";
import { OrderCreateDialog } from "./order-create-dialog";
import {
  itemLabel,
  OrderMeta,
  orderLink,
  PRIORITIES,
  usePriorityLabels,
  WORK_ORDER_RECORD,
  WORK_ORDER_STATUSES,
} from "./order-ui";
import { useWorkOrderStatusLabels } from "./status";

const SORTS = ["-created", "due", "-priority", "item", "-number"] as const;
// What a saved view keeps: the filters, search and sort in the address.
const VIEW_KEYS = [
  "q",
  "status",
  "itemId",
  "projectId",
  "siteId",
  "from",
  "to",
  "sort",
];

/** The address as the API's filters; anything it doesn't know is left out. */
export function workOrderFilters(search: ModuleSearch) {
  const chosen = (search.status ?? "")
    .split(",")
    .filter((value) =>
      ["open", "late", ...WORK_ORDER_STATUSES].includes(
        value as (typeof WORK_ORDER_STATUSES)[number],
      ),
    );
  return {
    ...(search.q ? { q: search.q } : {}),
    ...(chosen.length > 0 ? { status: chosen.join(",") } : {}),
    ...(search.itemId ? { itemId: search.itemId } : {}),
    ...(search.projectId ? { projectId: search.projectId } : {}),
    ...(search.siteId ? { siteId: search.siteId } : {}),
    ...(search.from ? { from: search.from } : {}),
    ...(search.to ? { to: search.to } : {}),
  };
}

export function OrdersTab({
  workspaceId,
  search,
  onSearchChange,
}: ModuleTabProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const labels = useWorkOrderStatusLabels();
  const permissions = useWorkspacePermission();
  const { data: projects } = useGetProjects({ workspaceId });
  const sites = useSites(workspaceId);
  const [creating, setCreating] = useState(false);
  const [releasing, setReleasing] = useState(false);
  const [text, setText] = useState(search.q ?? "");
  const canCreate = permissions.canCreateWorkOrders();
  const canBulk = permissions.canUpdateWorkOrders();
  const priorityLabels = usePriorityLabels();
  const [bulkOpen, setBulkOpen] = useState(false);

  // The box is local while typing; the address follows a moment later.
  useEffect(() => setText(search.q ?? ""), [search.q]);
  useEffect(() => {
    const q = text.trim();
    if (q === (search.q ?? "")) return;
    const timer = setTimeout(() => onSearchChange({ q }), 250);
    return () => clearTimeout(timer);
  }, [text, search.q, onSearchChange]);

  const filters = workOrderFilters(search);
  const sort = SORTS.find((value) => value === search.sort) ?? "-created";
  const list = useWorkOrderList(workspaceId, {
    ...filters,
    sort,
  } as WorkOrderQuery);
  const orders = list.data?.pages.flatMap((page) => page.orders) ?? [];
  const filtered = Object.keys(filters).length > 0;
  const toolkit = useListToolkit({
    workspaceId,
    list: "work-orders",
    keys: VIEW_KEYS,
    address: search,
    onApply: onSearchChange,
    columns: [
      { id: "due", label: t("records:listTools.col.due") },
      { id: "finish", label: t("production:orders.fields.plannedFinish") },
      { id: "operation", label: t("production:orders.fields.now") },
      { id: "customer", label: t("production:orders.fields.customer") },
      { id: "quantity", label: t("production:orders.fields.quantity") },
      { id: "status", label: t("records:listTools.col.status") },
    ],
  });
  const selection = useRowSelection(
    orders.map((order) => order.id),
    JSON.stringify([filters, sort]),
  );
  const bulkFields: BulkFieldOption[] = [
    {
      name: "priority",
      label: t("production:orders.fields.priority"),
      kind: "choice",
      options: PRIORITIES.map((value) => ({
        value,
        label: priorityLabels[value],
      })),
    },
    {
      name: "startDate",
      label: t("production:orders.fields.startDate"),
      kind: "day",
      clearable: true,
    },
    {
      name: "dueDate",
      label: t("production:orders.fields.dueDate"),
      kind: "day",
      clearable: true,
    },
  ];
  const liveSites = (sites.data ?? []).filter((site) => !site.archivedAt);
  const clear = () => {
    setText("");
    onSearchChange({
      q: "",
      status: "",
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
        <MoreActions
          actions={
            permissions.canReleaseWorkOrders()
              ? [
                  {
                    id: "release",
                    label: t("production:orders.bulk.open"),
                    icon: CheckCheck,
                    onSelect: () => setReleasing(true),
                  },
                ]
              : []
          }
        />
        {canCreate && (
          <HeaderAction
            icon={Plus}
            label={t("production:orders.new")}
            onClick={() => setCreating(true)}
          />
        )}
      </PageActions>
      <ListToolbar
        trailing={
          <>
            <ListToolkitMenus toolkit={toolkit} />
            <ImportOpenOrdersButton workspaceId={workspaceId} kind="work" />
            <ExportCsvButton
              workspaceId={workspaceId}
              recordType={WORK_ORDER_RECORD}
              query={filters}
            />
          </>
        }
      >
        <ToolbarSearch
          value={text}
          onChange={setText}
          label={t("production:orders.list.search")}
        />
        <OptionSelect
          size="sm"
          className={FILTER_SELECT}
          label={t("production:orders.fields.status")}
          noneLabel={t("production:orders.list.anyStatus")}
          value={filters.status ?? null}
          onChange={(value) => onSearchChange({ status: value ?? "" })}
          options={[
            { value: "open", label: t("production:orders.list.open") },
            { value: "late", label: t("production:orders.list.late") },
            ...WORK_ORDER_STATUSES.map((value) => ({
              value,
              label: labels[value],
            })),
          ]}
        />
        {(projects?.length ?? 0) > 1 && (
          <OptionSelect
            size="sm"
            className={FILTER_SELECT}
            label={t("production:orders.fields.project")}
            noneLabel={t("production:orders.list.anyProject")}
            value={search.projectId ?? null}
            onChange={(value) => onSearchChange({ projectId: value ?? "" })}
            options={(projects ?? []).map((project) => ({
              value: project.id,
              label: project.name,
            }))}
          />
        )}
        {liveSites.length > 1 && (
          <SitePicker
            size="sm"
            className={FILTER_SELECT}
            workspaceId={workspaceId}
            label={t("production:orders.fields.site")}
            noneLabel={t("production:orders.list.anySite")}
            value={search.siteId ?? null}
            onChange={(siteId) => onSearchChange({ siteId: siteId ?? "" })}
          />
        )}
        <OptionSelect
          size="sm"
          className={FILTER_SELECT}
          label={t("production:orders.list.sort")}
          value={sort}
          onChange={(value) =>
            onSearchChange({
              sort: !value || value === "-created" ? "" : value,
            })
          }
          options={[
            {
              value: "-created",
              label: t("production:orders.list.sortNewest"),
            },
            { value: "due", label: t("production:orders.list.sortDue") },
            {
              value: "-priority",
              label: t("production:orders.list.sortPriority"),
            },
            { value: "item", label: t("production:orders.list.sortItem") },
            { value: "-number", label: t("production:orders.list.sortNumber") },
          ]}
        />
      </ListToolbar>

      {list.isPending ? (
        <RowsSkeleton />
      ) : list.isError ? (
        <LoadError onRetry={() => void list.refetch()} />
      ) : orders.length === 0 ? (
        filtered ? (
          <EmptyState
            icon={<SearchX aria-hidden />}
            title={t("production:orders.list.noMatchTitle")}
            description={t("production:orders.list.noMatchDescription")}
            action={
              <Button variant="outline" size="sm" onClick={clear}>
                {t("production:orders.list.clear")}
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon={<ClipboardList aria-hidden />}
            title={t("production:orders.list.emptyTitle")}
            description={t("production:orders.list.emptyDescription")}
            action={
              canCreate ? (
                <Button size="sm" onClick={() => setCreating(true)}>
                  <Plus aria-hidden />
                  {t("production:orders.new")}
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
          <ListRows label={t("production:tabs.orders")}>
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
          {list.hasNextPage && (
            <div className="flex justify-center p-4">
              <Button
                variant="outline"
                size="sm"
                loading={list.isFetchingNextPage}
                onClick={() => void list.fetchNextPage()}
              >
                {t("production:orders.list.more")}
              </Button>
            </div>
          )}
        </>
      )}

      {bulkOpen && (
        <BulkUpdateDialog
          workspaceId={workspaceId}
          list="work-orders"
          fields={bulkFields}
          rows={orders
            .filter((order) => selection.isChosen(order.id))
            .map((order) => ({
              id: order.id,
              label: `${order.number} · ${order.item.name}`,
            }))}
          invalidate={workOrderKeys.all(workspaceId)}
          onOpenChange={setBulkOpen}
          onDone={selection.clear}
        />
      )}
      {canCreate && (
        <OrderCreateDialog
          workspaceId={workspaceId}
          open={creating}
          onOpenChange={setCreating}
          onCreated={(created) => {
            const [order] = created;
            if (created.length !== 1 || !order) return;
            void navigate({
              to: "/dashboard/workspace/$workspaceId/production/orders/$orderId",
              params: { workspaceId, orderId: order.id },
            });
          }}
        />
      )}
      {permissions.canReleaseWorkOrders() && (
        <BulkReleaseDialog
          workspaceId={workspaceId}
          open={releasing}
          onOpenChange={setReleasing}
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
  order: WorkOrderSummary;
  toolkit: ListToolkit;
}) {
  const done = order.status === "closed" || order.status === "cancelled";
  return (
    <ListRowLink
      link={orderLink(workspaceId, order.id)}
      number={order.number}
      title={`${itemLabel(order.item)} ${order.item.name}`}
      muted={done}
      meta={<OrderMeta order={order} show={toolkit.visible} />}
    />
  );
}

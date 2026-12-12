import { Link } from "@tanstack/react-router";
import { ClipboardList, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import ExportCsvButton from "@/components/app-record/export-csv-button";
import useAuth from "@/components/providers/auth-provider/hooks/use-auth";
import { Button } from "@/components/ui/button";
import type {
  MaintenanceOrder,
  OrderQuery,
} from "@/fetchers/maintenance/maintenance";
import { useOrders } from "@/hooks/queries/maintenance/use-maintenance";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDueDay, isPastDue } from "@/lib/maintenance/datetime";
import { getPriorityIcon } from "@/lib/priority";
import { useSharedDeviceMode } from "@/lib/shared-device";
import {
  EmptyState,
  ImpactBadge,
  ListRowLink,
  ListRows,
  ListToolbar,
  LoadError,
  MetaLine,
  OptionSelect,
  OrderStatusBadge,
  RowsSkeleton,
  ToolbarSearch,
  useMaintenanceLabels,
} from "./maintenance-common";
import { WorkCenterOptions } from "./maintenance-pickers";

const SEARCH_DEBOUNCE_MS = 250;
type StatusFilter = "active" | "closed" | "all";

// Only what jumps the queue is worth an icon on a row.
const FLAGGED_PRIORITIES = new Set(["high", "urgent"]);

/** A toolbar filter that is simply on or off. */
function FilterToggle({
  pressed,
  onChange,
  children,
}: {
  pressed: boolean;
  onChange: (pressed: boolean) => void;
  children: string;
}) {
  return (
    <Button
      variant="outline"
      size="sm"
      aria-pressed={pressed}
      className="h-7.5 text-xs aria-pressed:border-primary aria-pressed:bg-accent sm:h-7.5 sm:text-xs"
      onClick={() => onChange(!pressed)}
    >
      {children}
    </Button>
  );
}

/** One order as a list row: number and title, then status and meta. */
export function OrderRow({
  workspaceId,
  order,
}: {
  workspaceId: string;
  order: MaintenanceOrder;
}) {
  const { t, i18n } = useTranslation();
  const labels = useMaintenanceLabels();
  const closed = order.status === "completed" || order.status === "cancelled";
  const overdue = !closed && isPastDue(order.task.dueDate);
  return (
    <li>
      <ListRowLink
        link={
          <Link
            to="/dashboard/workspace/$workspaceId/maintenance/orders/$orderId"
            params={{ workspaceId, orderId: order.id }}
          />
        }
        number={order.number}
        title={order.task.title}
        muted={closed}
        meta={
          <>
            <OrderStatusBadge status={order.status} />
            <ImpactBadge impact={order.impact} closed={closed} />
            {!closed && FLAGGED_PRIORITIES.has(order.task.priority) && (
              <span
                role="img"
                className="inline-flex [&>svg]:size-3.5"
                aria-label={labels.priority[order.task.priority]}
                title={labels.priority[order.task.priority]}
              >
                {getPriorityIcon(order.task.priority)}
              </span>
            )}
            <MetaLine
              parts={[
                order.source === "scheduled" ? labels.source.scheduled : null,
                order.fromFloor ? t("maintenance:orders.fromFloor") : null,
                order.workCenter?.name ?? order.asset?.name ?? null,
                order.task.assigneeName ?? t("maintenance:orders.unassigned"),
                order.task.dueDate ? (
                  <span
                    key="due"
                    className={
                      overdue ? "text-destructive-foreground" : undefined
                    }
                  >
                    {formatDueDay(order.task.dueDate, i18n.language)}
                    {overdue && ` · ${t("maintenance:orders.overdue")}`}
                  </span>
                ) : null,
              ]}
            />
          </>
        }
      />
    </li>
  );
}

/** Orders, newest first; active ones by default. */
export function OrdersTab({
  workspaceId,
  onRaise,
}: {
  workspaceId: string;
  onRaise: () => void;
}) {
  const { t } = useTranslation();
  const labels = useMaintenanceLabels();
  const { user } = useAuth();
  const onDevice = useSharedDeviceMode();
  const { canCreateMaintenance, canCreateTasks, canReadWorkCenters } =
    useWorkspacePermission();
  const [status, setStatus] = useState<StatusFilter>("active");
  const [source, setSource] = useState<string | null>(null);
  const [workCenterId, setWorkCenterId] = useState<string | null>(null);
  const [mine, setMine] = useState(false);
  const [down, setDown] = useState(false);
  const [overdue, setOverdue] = useState(false);
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setQ(text.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [text]);

  const query: OrderQuery = {
    status,
    ...(source ? { source: source as NonNullable<OrderQuery["source"]> } : {}),
    ...(workCenterId ? { workCenterId } : {}),
    ...(mine && user?.id ? { assigneeId: user.id } : {}),
    ...(down ? { impact: "down" as const } : {}),
    ...(overdue ? { overdue: "true" as const } : {}),
    ...(q ? { q } : {}),
  };
  const orders = useOrders(workspaceId, query);
  const items = orders.data?.items ?? [];
  const filtered =
    status !== "active" ||
    source !== null ||
    workCenterId !== null ||
    mine ||
    down ||
    overdue ||
    q !== "";

  let content: React.ReactNode;
  if (orders.isPending) {
    content = <RowsSkeleton />;
  } else if (orders.isError) {
    content = <LoadError onRetry={() => void orders.refetch()} />;
  } else if (items.length === 0 && filtered) {
    content = (
      <EmptyState
        title={t("maintenance:orders.noMatchTitle")}
        description={t("maintenance:orders.noMatchDescription")}
        action={
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setText("");
              setQ("");
              setStatus("active");
              setSource(null);
              setWorkCenterId(null);
              setMine(false);
              setDown(false);
              setOverdue(false);
            }}
          >
            {t("maintenance:common.clearFilters")}
          </Button>
        }
      />
    );
  } else if (items.length === 0) {
    content = (
      <EmptyState
        icon={<ClipboardList aria-hidden />}
        title={t("maintenance:orders.emptyTitle")}
        description={t("maintenance:orders.emptyDescription")}
        action={
          canCreateMaintenance() && canCreateTasks() && !onDevice ? (
            <Button size="sm" onClick={onRaise}>
              <Plus aria-hidden />
              {t("maintenance:actions.raise")}
            </Button>
          ) : undefined
        }
      />
    );
  } else {
    content = (
      <>
        <ListRows label={t("maintenance:tabs.orders")}>
          {items.map((order) => (
            <OrderRow key={order.id} workspaceId={workspaceId} order={order} />
          ))}
        </ListRows>
        {orders.data?.truncated && (
          <p className="px-3 py-3 text-muted-foreground text-xs sm:px-4">
            {t("maintenance:orders.truncated")}
          </p>
        )}
      </>
    );
  }

  return (
    <div className="flex min-h-full flex-col">
      <ListToolbar
        trailing={
          onDevice ? undefined : (
            <ExportCsvButton
              workspaceId={workspaceId}
              recordType="maintenance_order"
              query={query}
            />
          )
        }
      >
        <ToolbarSearch
          value={text}
          onChange={setText}
          label={t("maintenance:orders.search")}
        />
        <FilterToggle pressed={mine} onChange={setMine}>
          {t("maintenance:orders.mine")}
        </FilterToggle>
        <FilterToggle pressed={down} onChange={setDown}>
          {labels.impact.down}
        </FilterToggle>
        <FilterToggle pressed={overdue} onChange={setOverdue}>
          {t("maintenance:orders.overdue")}
        </FilterToggle>
        <OptionSelect
          size="sm"
          label={t("maintenance:orders.statusFilter")}
          value={status}
          onChange={(value) =>
            setStatus((value as StatusFilter | null) ?? "active")
          }
          options={[
            { value: "active", label: t("maintenance:orders.filterActive") },
            { value: "closed", label: t("maintenance:orders.filterClosed") },
            { value: "all", label: t("maintenance:orders.filterAll") },
          ]}
        />
        <OptionSelect
          size="sm"
          label={t("maintenance:orders.sourceFilter")}
          value={source}
          onChange={setSource}
          noneLabel={t("maintenance:orders.anySource")}
          options={Object.entries(labels.source).map(([value, label]) => ({
            value,
            label,
          }))}
        />
        {canReadWorkCenters() && (
          <WorkCenterOptions
            size="sm"
            workspaceId={workspaceId}
            label={t("maintenance:detail.workCenter")}
            noneLabel={t("maintenance:kpis.allWorkCenters")}
            value={workCenterId}
            onChange={setWorkCenterId}
          />
        )}
      </ListToolbar>
      {content}
    </div>
  );
}

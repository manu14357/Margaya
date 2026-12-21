import { Link } from "@tanstack/react-router";
import { Truck } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  EmptyState,
  ListRows,
  ListToolbar,
  LoadError,
  OptionSelect,
  RowsSkeleton,
} from "@/components/maintenance/maintenance-common";
import { SiteFilter } from "@/components/scheduling/schedule-ui";
import { Badge } from "@/components/ui/badge";
import type { OutboundLine } from "@/fetchers/planning/planning";
import { useOutboundSchedule } from "@/hooks/queries/planning/use-planning";
import { cn } from "@/lib/cn";
import type { ModuleTabProps } from "@/lib/module-search";
import { useDay, useQuantity } from "./planning-words";

const DAYS = ["7", "14", "30"] as const;

/** What has to ship soon: late lines first, with the stock and work behind them. */
export function OutboundTab({
  workspaceId,
  search,
  onSearchChange,
}: ModuleTabProps) {
  const { t } = useTranslation();
  const days = DAYS.find((one) => one === search.view) ?? "14";
  const list = useOutboundSchedule(workspaceId, {
    days,
    siteId: search.siteId,
  });
  const rows = list.data?.lines ?? [];
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ListToolbar>
        <OptionSelect
          size="sm"
          label={t("planning:outbound.within")}
          value={days}
          onChange={(next) =>
            onSearchChange({ view: next === "14" ? "" : (next ?? "") })
          }
          options={DAYS.map((value) => ({
            value,
            label: t("planning:outbound.days", { count: Number(value) }),
          }))}
        />
        <SiteFilter
          workspaceId={workspaceId}
          value={search.siteId}
          onChange={(siteId) => onSearchChange({ siteId })}
        />
      </ListToolbar>
      {list.isPending ? (
        <RowsSkeleton />
      ) : list.isError ? (
        <LoadError onRetry={() => void list.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<Truck aria-hidden />}
          title={t("planning:outbound.emptyTitle")}
          description={t("planning:outbound.emptyDescription")}
        />
      ) : (
        <ListRows label={t("planning:tabs.outbound")}>
          {rows.map((row) => (
            <OutboundRow key={row.lineId} workspaceId={workspaceId} row={row} />
          ))}
        </ListRows>
      )}
    </div>
  );
}

function OutboundRow({
  workspaceId,
  row,
}: {
  workspaceId: string;
  row: OutboundLine;
}) {
  const { t } = useTranslation();
  const day = useDay();
  const quantity = useQuantity();
  const state = {
    ready: { label: t("planning:outbound.ready"), variant: "success" as const },
    short: { label: t("planning:outbound.short"), variant: "error" as const },
    making: { label: t("planning:outbound.making"), variant: "info" as const },
  }[row.state];
  return (
    <li className="flex min-w-0 flex-col gap-1 px-3 py-2 hover:bg-accent/40 sm:flex-row sm:items-center sm:gap-3 sm:px-4">
      <span
        className={cn(
          "w-24 shrink-0 text-xs tabular-nums",
          row.late
            ? "font-medium text-destructive-foreground"
            : "text-muted-foreground",
        )}
      >
        {row.late
          ? t("planning:outbound.lateSince", { day: day(row.promisedDate) })
          : day(row.promisedDate)}
      </span>
      <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
        <Link
          to="/dashboard/workspace/$workspaceId/sales/orders/$orderId"
          params={{ workspaceId, orderId: row.order.id }}
          className="font-mono text-[11px] text-muted-foreground hover:underline"
        >
          {row.order.number}
        </Link>
        <span className="min-w-0 truncate font-medium text-[13px]">
          {row.item ? `${row.item.number} · ${row.item.name}` : row.description}
        </span>
        <span className="text-muted-foreground text-xs">{row.customer}</span>
      </span>
      <span className="flex flex-wrap items-center gap-2 text-xs sm:justify-end">
        <span className="tabular-nums">
          {quantity(row.quantity)} {row.item?.unit ?? ""}
        </span>
        {row.available !== null && (
          <span className="text-muted-foreground">
            {t("planning:outbound.available", {
              quantity: quantity(row.available),
            })}
          </span>
        )}
        {row.workOrder && (
          <Link
            to="/dashboard/workspace/$workspaceId/production/orders/$orderId"
            params={{ workspaceId, orderId: row.workOrder.id }}
            className="font-mono text-muted-foreground hover:underline"
          >
            {row.workOrder.number}
          </Link>
        )}
        <Badge variant={state.variant}>{state.label}</Badge>
      </span>
    </li>
  );
}

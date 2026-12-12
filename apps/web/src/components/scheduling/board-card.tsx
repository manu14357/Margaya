import { Link } from "@tanstack/react-router";
import {
  CalendarClock,
  CalendarX2,
  ChartGantt,
  MoreHorizontal,
} from "lucide-react";
import type { HTMLAttributes, ReactNode, Ref } from "react";
import { useTranslation } from "react-i18next";
import { useFormatQuantity } from "@/components/inventory/quantity";
import { MetaLine } from "@/components/maintenance/maintenance-common";
import { orderLink, PriorityMark } from "@/components/production/order-ui";
import { WorkOrderStatusBadge } from "@/components/production/status";
import { Button } from "@/components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "@/components/ui/menu";
import type { PlanOrder } from "@/fetchers/scheduling/schedule";
import { cn } from "@/lib/cn";
import { ProjectedFinish } from "./schedule-ui";
import type { ScheduleFormat } from "./schedule-words";

/** An order on the board of days: what, how many, and when it will be done. */
export function BoardCard({
  workspaceId,
  order,
  format,
  showDue,
  tools,
  className,
  ref,
  ...props
}: {
  workspaceId: string;
  order: PlanOrder;
  format: ScheduleFormat;
  /** Where the column doesn't say the date. */
  showDue?: boolean;
  tools?: ReactNode;
  ref?: Ref<HTMLDivElement>;
} & HTMLAttributes<HTMLDivElement>) {
  const { t } = useTranslation();
  const quantity = useFormatQuantity();
  return (
    <div
      ref={ref}
      className={cn(
        "relative flex min-w-0 flex-col gap-1.5 rounded-lg border border-border/80 bg-card p-2.5 text-sm shadow-xs/5",
        className,
      )}
      data-slot="schedule-card"
      {...props}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <span className="[&_a]:rounded-sm [&_a]:font-medium [&_a]:leading-snug [&_a]:outline-none [&_a]:focus-visible:ring-2 [&_a]:focus-visible:ring-ring [&_a]:hover:underline">
            {orderLink(workspaceId, order.id, order.number)}
          </span>
          <span className="block break-words text-muted-foreground">
            {order.item.name}
          </span>
        </div>
        {tools && <div className="-me-1 -mt-1 flex shrink-0">{tools}</div>}
      </div>
      <MetaLine
        parts={[
          quantity(order.quantity, order.item.unit),
          (order.priority === "high" || order.priority === "urgent") && (
            <PriorityMark key="priority" priority={order.priority} />
          ),
          order.customerName,
          showDue &&
            order.dueDate &&
            t("production:orders.due", { date: format.day(order.dueDate) }),
        ]}
      />
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground text-xs">
        <WorkOrderStatusBadge status={order.status} />
        {order.projectedEnd && (
          <ProjectedFinish
            date={format.dayOfInstant(order.projectedEnd)}
            late={order.late}
          />
        )}
      </div>
    </div>
  );
}

/** What a drag does, without a drag. */
export function BoardCardMenu({
  workspaceId,
  order,
  onSetDue,
  onClearDue,
}: {
  workspaceId: string;
  order: PlanOrder;
  /** Both left out for people who may not change orders. */
  onSetDue?: () => void;
  onClearDue?: () => void;
}) {
  const { t } = useTranslation();
  const label = t("scheduling:board.actions", { number: order.number });
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={label}
            title={label}
          />
        }
      >
        <MoreHorizontal aria-hidden />
      </MenuTrigger>
      <MenuPopup align="end">
        {onSetDue && (
          <MenuItem onClick={onSetDue}>
            <CalendarClock aria-hidden />
            {t("scheduling:board.setDue")}
          </MenuItem>
        )}
        {onClearDue && order.dueDate && (
          <MenuItem onClick={onClearDue}>
            <CalendarX2 aria-hidden />
            {t("scheduling:board.clearDue")}
          </MenuItem>
        )}
        <MenuItem
          render={
            <Link
              to="/dashboard/workspace/$workspaceId/scheduling"
              params={{ workspaceId }}
              search={{ tab: "timeline", view: "orders", q: order.number }}
            />
          }
        >
          <ChartGantt aria-hidden />
          {t("scheduling:board.onTimeline")}
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

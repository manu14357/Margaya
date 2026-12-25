import { compareDecimal } from "@margaya/apps";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { CustomerLink } from "@/components/customers/customer-parts";
import { useFormatQuantity } from "@/components/inventory/quantity";
import {
  PropertyPanel,
  PropertyRow,
} from "@/components/maintenance/maintenance-common";
import { TEXT_LINK } from "@/components/purchasing/supplier-ui";
import { ProjectedFinish } from "@/components/scheduling/schedule-ui";
import type { WorkOrder } from "@/fetchers/production/work-orders";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDateMedium } from "@/lib/format";
import { FinalInspectionRow } from "./order-final-inspection";
import { itemLabel, orderFinish, useDay, usePriorityLabels } from "./order-ui";

/** The order beside its operations. Empty fields stay out of the way. */
export function OrderProperties({
  workspaceId,
  order,
}: {
  workspaceId: string;
  order: WorkOrder;
}) {
  const { t, i18n } = useTranslation();
  const day = useDay();
  const format = useFormatQuantity();
  const priorities = usePriorityLabels();
  const { canReadItems, canReadSchedule } = useWorkspacePermission();
  const apps = useWorkspaceApps(workspaceId);
  // The customer's page lives in Sales, or in Service without Sales.
  const customerApp = apps.isEnabled("sales")
    ? ("sales" as const)
    : apps.isEnabled("service")
      ? ("service" as const)
      : null;
  const unit = order.item.unit;
  const above = (value: string) => compareDecimal(value, "0") > 0;

  const row = (label: string, value: ReactNode) =>
    value ? <PropertyRow label={label}>{value}</PropertyRow> : null;
  const moment = (label: string, at: string | null, name?: string) =>
    row(
      label,
      at && (
        <span className="min-w-0">
          {formatDateMedium(at, i18n.language)}
          {name && (
            <span className="block break-words text-muted-foreground text-xs">
              {name}
            </span>
          )}
        </span>
      ),
    );
  const planned = orderFinish(order);
  const plannedFinish = planned && (
    <ProjectedFinish
      short
      date={formatDateMedium(planned.finish, i18n.language)}
      late={planned.late}
    />
  );
  const item = `${itemLabel(order.item)} ${order.item.name}`;

  return (
    <PropertyPanel title={t("production:orders.details")}>
      {row(
        t("production:orders.fields.item"),
        canReadItems() ? (
          <Link
            to="/dashboard/workspace/$workspaceId/items/item/$itemId"
            params={{ workspaceId, itemId: order.item.id }}
            className={TEXT_LINK}
          >
            {item}
          </Link>
        ) : (
          item
        ),
      )}
      {row(
        t("production:orders.fields.quantity"),
        <span>
          {format(order.quantity, unit)}
          {above(order.scrapAllowance) && (
            <span className="block text-muted-foreground text-xs">
              {t("production:orders.allowance", {
                quantity: format(order.scrapAllowance, unit),
              })}
            </span>
          )}
        </span>,
      )}
      {row(
        t("production:orders.fields.received"),
        above(order.receivedQuantity) && format(order.receivedQuantity, unit),
      )}
      {row(
        t("production:orders.fields.startDate"),
        order.startDate && day(order.startDate),
      )}
      {row(
        t("production:orders.fields.dueDate"),
        order.dueDate && (
          <span className={order.late ? "text-destructive-foreground" : ""}>
            {day(order.dueDate)}
            {order.deadlineType === "hard" && (
              <span className="ml-1.5 text-muted-foreground text-xs">
                {t("production:orders.deadline.hardShort")}
              </span>
            )}
          </span>
        ),
      )}
      {row(
        t("production:orders.fields.plannedFinish"),
        plannedFinish && canReadSchedule() ? (
          <Link
            to="/dashboard/workspace/$workspaceId/scheduling"
            params={{ workspaceId }}
            search={{ tab: "timeline", view: "orders", q: order.number }}
            className={TEXT_LINK}
          >
            {plannedFinish}
          </Link>
        ) : (
          plannedFinish
        ),
      )}
      {row(
        t("production:orders.fields.priority"),
        order.priority !== "normal" && priorities[order.priority],
      )}
      {row(
        t("production:orders.fields.task"),
        <Link
          to="/dashboard/workspace/$workspaceId/project/$projectId/task/$taskId"
          params={{
            workspaceId,
            projectId: order.task.projectId,
            taskId: order.task.id,
          }}
          title={order.task.title}
          className={TEXT_LINK}
        >
          {order.task.key}
        </Link>,
      )}
      {row(t("production:orders.fields.project"), order.project.name)}
      {row(t("production:orders.fields.site"), order.site?.name)}
      {row(t("production:orders.fields.bin"), order.outputBin?.code)}
      {row(
        t("production:orders.fields.madeFor"),
        order.parent && (
          <Link
            to="/dashboard/workspace/$workspaceId/production/orders/$orderId"
            params={{ workspaceId, orderId: order.parent.id }}
            className={TEXT_LINK}
          >
            {order.parent.number}
          </Link>
        ),
      )}
      {row(
        t("production:orders.fields.customer"),
        order.customerName &&
          (order.customerId && customerApp ? (
            <CustomerLink
              workspaceId={workspaceId}
              customerId={order.customerId}
              name={order.customerName}
              app={customerApp}
            />
          ) : (
            order.customerName
          )),
      )}
      {row(t("production:orders.fields.reference"), order.reference)}
      {row(
        t("production:orders.fields.method"),
        order.method &&
          t("production:orders.methodVersion", {
            version: order.method.version,
          }),
      )}
      {moment(
        t("production:status.released"),
        order.releasedAt,
        order.releasedBy?.name,
      )}
      {moment(t("production:orders.fields.started"), order.startedAt)}
      {moment(
        t("production:status.completed"),
        order.completedAt,
        order.completedBy?.name,
      )}
      {moment(
        t("production:status.closed"),
        order.closedAt,
        order.closedBy?.name,
      )}
      {moment(
        t("production:status.cancelled"),
        order.cancelledAt,
        order.cancelledBy?.name,
      )}
      <FinalInspectionRow workspaceId={workspaceId} order={order} />
      {row(t("production:orders.cancel.reason"), order.cancelReason)}
    </PropertyPanel>
  );
}

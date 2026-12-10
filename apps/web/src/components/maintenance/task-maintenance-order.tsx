import { Link } from "@tanstack/react-router";
import { Wrench } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useTaskOrder } from "@/hooks/queries/maintenance/use-maintenance";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import type { TaskPropertySlotProps } from "@/lib/task-property-slots";
import { OrderStatusBadge } from "./maintenance-common";

/**
 * The task sidebar's maintenance order, when the task is one. Nothing at all
 * while the Maintenance app is off or the task is no order, so other
 * workspaces see no change and make no request.
 */
export default function TaskMaintenanceOrder({
  task,
  layout,
  workspaceId,
}: TaskPropertySlotProps["sidebar"]) {
  const { t } = useTranslation();
  const apps = useWorkspaceApps(workspaceId);
  const { canReadMaintenance } = useWorkspacePermission();
  const readable = apps.isEnabled("maintenance") && canReadMaintenance();
  const { data: order, isError } = useTaskOrder(task.id, readable);
  if (!readable || (!order && !isError)) return null;

  return (
    <div className="flex min-w-0 items-center gap-1.5 px-1.5 text-sm">
      <Wrench aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      {/* The properties sidebar ("stack") labels the row itself. */}
      {layout === "row" && (
        <span className="shrink-0 text-muted-foreground text-xs">
          {t("maintenance:task.title")}
        </span>
      )}
      {isError || !order ? (
        <span role="alert" className="text-destructive text-xs">
          {t("maintenance:task.loadError")}
        </span>
      ) : (
        <span className="flex min-w-0 flex-wrap items-center gap-1.5">
          <Link
            to="/dashboard/workspace/$workspaceId/maintenance/orders/$orderId"
            params={{ workspaceId, orderId: order.id }}
            className="truncate rounded-sm font-medium text-xs tabular-nums hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {order.number}
          </Link>
          <OrderStatusBadge status={order.status} />
        </span>
      )}
    </div>
  );
}

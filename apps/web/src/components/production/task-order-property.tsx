import { Factory } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  useSeesWorkOrders,
  useTaskOrder,
} from "@/hooks/queries/production/use-work-orders";
import useGetProject from "@/hooks/queries/project/use-get-project";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import { formatTaskKey } from "@/lib/task-key";
import type { TaskPropertySlotProps } from "@/lib/task-property-slots";
import { OrderCreateDialog } from "./order-create-dialog";
import { itemLabel, orderLink } from "./order-ui";
import { QuantityProgress, WorkOrderStatusBadge } from "./status";

/**
 * The task sidebar's "Work order" property: the order this task is the card
 * of, or a way to make the task one. Hidden while Production is off.
 */
export function TaskOrderProperty({
  task,
  layout,
  workspaceId,
  projectId,
}: TaskPropertySlotProps["sidebar"]) {
  const { t } = useTranslation();
  const enabled = useSeesWorkOrders(workspaceId);
  const { canCreateWorkOrders } = useWorkspacePermission();
  const { data: order, isSuccess } = useTaskOrder(workspaceId, task.id);
  const { data: project } = useGetProject({ id: projectId, workspaceId });
  const [creating, setCreating] = useState(false);
  const stack = layout === "stack";
  if (!enabled || !isSuccess) return null;

  if (order) {
    const open = (
      <Button
        variant="ghost"
        size="sm"
        title={`${order.number} · ${itemLabel(order.item)} ${order.item.name}`}
        className={cn("h-7 min-w-0 justify-start gap-1.5 px-1.5")}
        render={orderLink(workspaceId, order.id)}
      >
        <Factory aria-hidden className="size-3.5 text-muted-foreground" />
        <span className="shrink-0 font-mono text-xs">{order.number}</span>
      </Button>
    );
    if (!stack) return open;
    return (
      <div className="flex min-w-0 flex-col gap-1.5">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          {open}
          <WorkOrderStatusBadge status={order.status} />
        </div>
        <QuantityProgress
          className="px-1.5"
          good={order.completedQuantity}
          scrapped={order.scrappedQuantity}
          target={order.quantity}
          unit={order.item.unit}
        />
      </div>
    );
  }

  if (!canCreateWorkOrders()) return null;
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        className={cn("h-7 justify-start gap-1.5 px-1.5", stack && "w-full")}
        onClick={() => setCreating(true)}
      >
        <Factory aria-hidden className="size-3.5 text-muted-foreground" />
        <span className="font-semibold text-muted-foreground text-xs">
          {stack
            ? t("production:orders.taskPanel.add")
            : t("production:orders.taskPanel.title")}
        </span>
      </Button>
      <OrderCreateDialog
        workspaceId={workspaceId}
        open={creating}
        onOpenChange={setCreating}
        start={{
          task: {
            id: task.id,
            key: project ? formatTaskKey(project.slug, task.number) : "",
            projectId,
          },
          dueDate: task.dueDate ? String(task.dueDate).slice(0, 10) : null,
        }}
        // The panel shows the new order by itself.
        onCreated={() => {}}
      />
    </>
  );
}

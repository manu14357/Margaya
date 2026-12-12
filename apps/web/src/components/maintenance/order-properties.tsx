import { Link } from "@tanstack/react-router";
import { ExternalLink } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { TaskCostRow } from "@/components/service/task-cost-row";
import TaskAssigneePopover from "@/components/task/task-assignee-popover";
import TaskDueDatePopover from "@/components/task/task-due-date-popover";
import TaskPriorityPopover from "@/components/task/task-priority-popover";
import TaskTimeTracking from "@/components/time-entry/task-time-tracking";
import { Button } from "@/components/ui/button";
import type {
  MaintenanceOrder,
  OrderImpact,
  UpdateOrderInput,
} from "@/fetchers/maintenance/maintenance";
import { useUpdateOrder } from "@/hooks/mutations/maintenance/use-maintenance-mutations";
import useGetTask from "@/hooks/queries/task/use-get-task";
import { useProjectFeatures } from "@/hooks/use-project-features";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDueDay, isPastDue } from "@/lib/maintenance/datetime";
import { useSharedDeviceMode } from "@/lib/shared-device";
import { embeddedAssignees } from "@/lib/task-assignees";
import { toast } from "@/lib/toast";
import type Task from "@/types/task";
import {
  errorText,
  OptionSelect,
  PropertyPanel,
  PropertyRow,
  useMaintenanceLabels,
} from "./maintenance-common";

export const ORDER_IMPACTS: OrderImpact[] = [
  "down",
  "impact",
  "planned",
  "none",
];
export const ORDER_SEVERITIES = [
  "operator_performed",
  "support_required",
  "oem_required",
  "preventive",
] as const;

const LINK =
  "rounded-sm underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
// A value that opens its picker: reads like the plain values around it.
const VALUE = "-ms-2 h-auto min-h-7 max-w-full justify-start px-2 font-normal";
const SELECT =
  "-ms-2 h-7 max-w-full border-transparent bg-transparent px-2 shadow-none before:hidden pointer-coarse:h-9";

/** The order's properties, changed where they stand. */
export function OrderProperties({
  workspaceId,
  order,
}: {
  workspaceId: string;
  order: MaintenanceOrder;
}) {
  const { t, i18n } = useTranslation();
  const labels = useMaintenanceLabels();
  const update = useUpdateOrder();
  const { data } = useGetTask(order.task.id);
  const task = data as Task | undefined;
  const { isEnabled } = useProjectFeatures({
    projectId: order.task.projectId,
    workspaceId,
  });
  const { canReadWorkCenters, canReadAssets, canUpdateTasks, canAssignTasks } =
    useWorkspacePermission();
  // Work-center pages are office screens; a shared device can't open them.
  const onDevice = useSharedDeviceMode();
  const canEdit = order.allowedActions.includes("edit");
  const open = order.status !== "completed" && order.status !== "cancelled";

  const save = (json: UpdateOrderInput) =>
    update.mutate(
      { id: order.id, json },
      {
        onError: (caught) =>
          toast.error(errorText(caught, t("maintenance:detail.saveError"))),
      },
    );

  // The task is fresher than the order: its pickers change it first.
  const assignees =
    (task
      ? embeddedAssignees(task).map((person) => person.name)
      : [order.task.assigneeName]
    )
      .filter(Boolean)
      .join(", ") || null;
  const priority = task?.priority ?? order.task.priority;
  const dueDate = task ? task.dueDate : order.task.dueDate;
  const overdue = open && isPastDue(dueDate);

  const muted = (text: string): ReactNode => (
    <span className="text-muted-foreground">{text}</span>
  );
  const button = (content: ReactNode, name: string) => (
    <Button variant="ghost" size="sm" className={VALUE} aria-label={name}>
      <span className="min-w-0 truncate">{content}</span>
    </Button>
  );
  const dueText = (
    <span className={overdue ? "text-destructive-foreground" : undefined}>
      {formatDueDay(dueDate ?? null, i18n.language)}
      {overdue && ` · ${t("maintenance:orders.overdue")}`}
    </span>
  );

  return (
    <PropertyPanel title={t("maintenance:detail.properties")}>
      <PropertyRow label={t("maintenance:detail.assignee")}>
        {task && canAssignTasks() ? (
          <TaskAssigneePopover task={task} workspaceId={workspaceId}>
            {button(
              assignees ?? muted(t("maintenance:orders.unassigned")),
              `${t("maintenance:detail.assignee")}: ${assignees ?? t("maintenance:orders.unassigned")}`,
            )}
          </TaskAssigneePopover>
        ) : (
          (assignees ?? muted(t("maintenance:orders.unassigned")))
        )}
      </PropertyRow>
      <PropertyRow label={t("maintenance:orderForm.priority")}>
        {task && canUpdateTasks() ? (
          <TaskPriorityPopover task={task}>
            {button(
              labels.priority[priority] ?? priority,
              `${t("maintenance:orderForm.priority")}: ${labels.priority[priority] ?? priority}`,
            )}
          </TaskPriorityPopover>
        ) : (
          (labels.priority[priority] ?? priority)
        )}
      </PropertyRow>
      <PropertyRow label={t("maintenance:detail.dueDate")}>
        {task && canUpdateTasks() ? (
          <TaskDueDatePopover task={task}>
            {button(
              dueDate ? dueText : muted(t("maintenance:detail.setDate")),
              `${t("maintenance:detail.dueDate")}: ${formatDueDay(dueDate ?? null, i18n.language)}`,
            )}
          </TaskDueDatePopover>
        ) : (
          dueText
        )}
      </PropertyRow>
      {task && isEnabled("timeTracking") && (
        <PropertyRow label={t("tasks:timeTracking.label")}>
          <TaskTimeTracking
            task={task}
            layout="row"
            projectId={order.task.projectId}
            workspaceId={workspaceId}
          />
        </PropertyRow>
      )}
      {task && (
        <TaskCostRow
          workspaceId={workspaceId}
          projectId={order.task.projectId}
          task={task}
        />
      )}
      <PropertyRow label={t("maintenance:detail.impact")}>
        {canEdit ? (
          <OptionSelect
            className={SELECT}
            label={t("maintenance:detail.impact")}
            value={order.impact}
            disabled={update.isPending}
            onChange={(value) =>
              value && save({ impact: value as OrderImpact })
            }
            options={ORDER_IMPACTS.map((value) => ({
              value,
              label: labels.impact[value],
            }))}
          />
        ) : (
          labels.impact[order.impact]
        )}
      </PropertyRow>
      <PropertyRow label={t("maintenance:detail.severity")}>
        {canEdit ? (
          <OptionSelect
            className={SELECT}
            label={t("maintenance:detail.severity")}
            value={order.severity}
            disabled={update.isPending}
            onChange={(value) =>
              value && save({ severity: value as UpdateOrderInput["severity"] })
            }
            options={ORDER_SEVERITIES.map((value) => ({
              value,
              label: labels.severity[value],
            }))}
          />
        ) : (
          labels.severity[order.severity]
        )}
      </PropertyRow>
      <PropertyRow label={t("maintenance:detail.workCenter")}>
        {!order.workCenter ? (
          muted(t("maintenance:common.none"))
        ) : onDevice || !canReadWorkCenters() ? (
          order.workCenter.name
        ) : (
          <Link
            className={LINK}
            to="/dashboard/workspace/$workspaceId/maintenance/work-centers/$workCenterId"
            params={{ workspaceId, workCenterId: order.workCenter.id }}
          >
            {order.workCenter.name}
          </Link>
        )}
      </PropertyRow>
      {order.extraWorkCenters.length > 0 && (
        <PropertyRow label={t("maintenance:detail.alsoDown")}>
          {order.extraWorkCenters.map((item) => item.name).join(", ")}
        </PropertyRow>
      )}
      <PropertyRow label={t("maintenance:detail.asset")}>
        {!order.asset ? (
          muted(t("maintenance:common.none"))
        ) : canReadAssets() ? (
          <Link
            className={LINK}
            to="/dashboard/workspace/$workspaceId/assets/$assetId"
            params={{ workspaceId, assetId: order.asset.id }}
          >
            {`${order.asset.code} · ${order.asset.name}`}
          </Link>
        ) : (
          `${order.asset.code} · ${order.asset.name}`
        )}
      </PropertyRow>
      <PropertyRow label={t("maintenance:detail.source")}>
        {labels.source[order.source]}
      </PropertyRow>
      <PropertyRow label={t("maintenance:detail.task")}>
        <Link
          className={`inline-flex items-center gap-1 ${LINK}`}
          to="/dashboard/workspace/$workspaceId/project/$projectId/task/$taskId"
          params={{
            workspaceId,
            projectId: order.task.projectId,
            taskId: order.task.id,
          }}
        >
          <ExternalLink aria-hidden className="size-3.5" />
          {t("maintenance:detail.openTask")}
        </Link>
      </PropertyRow>
    </PropertyPanel>
  );
}

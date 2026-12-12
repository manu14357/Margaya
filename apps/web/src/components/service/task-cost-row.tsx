import { useTranslation } from "react-i18next";
import TaskCostCard from "@/components/costing/task-cost-card";
import { PropertyRow } from "@/components/maintenance/maintenance-common";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import type Task from "@/types/task";

/**
 * What a record's task cost, each hour at the rate it was logged with, as a
 * property row. A maintenance order shows it as a service job does; only
 * for cost:read while Costing is on.
 */
export function TaskCostRow({
  workspaceId,
  projectId,
  task,
}: {
  workspaceId: string;
  projectId: string;
  task: Task;
}) {
  const { t } = useTranslation();
  const { isEnabled } = useWorkspaceApps(workspaceId);
  const { canReadCosts } = useWorkspacePermission();
  if (!isEnabled("costing") || !canReadCosts()) return null;
  return (
    <PropertyRow label={t("costing:task.label")}>
      <TaskCostCard
        task={task}
        layout="row"
        projectId={projectId}
        workspaceId={workspaceId}
      />
    </PropertyRow>
  );
}

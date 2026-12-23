import { useCostingSettings } from "@/hooks/queries/costing/use-costing";
import { useTaskJob } from "@/hooks/queries/service/use-jobs";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { useSharedDeviceMode } from "@/lib/shared-device";

/**
 * Whether time forms offer the billable flag (only while Costing is on) and
 * what new time starts as. The flag itself is not money, so anyone who logs
 * time may set it. Give the task to start from its service job: hours are
 * billable when the customer pays for the job, as the API decides too.
 */
export function useBillableOption(
  workspaceId: string | undefined,
  taskId?: string,
) {
  const { isEnabled } = useWorkspaceApps(workspaceId);
  // A shared device can't read the costing settings; its time starts with the
  // workspace default, which the API applies.
  const onDevice = useSharedDeviceMode();
  const shown = isEnabled("costing") && !onDevice;
  const settings = useCostingSettings(workspaceId, shown);
  const { canReadServiceJobs } = useWorkspacePermission();
  const job = useTaskJob(
    workspaceId ?? "",
    taskId ?? "",
    shown && isEnabled("service") && canReadServiceJobs(),
  ).data?.job;
  return {
    shown,
    defaultBillable:
      job && job.status !== "cancelled"
        ? job.coverage === "billable"
        : (settings.data?.defaultBillable ?? false),
  };
}

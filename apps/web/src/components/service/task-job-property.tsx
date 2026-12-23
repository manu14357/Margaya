import { Wrench } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import useGetProject from "@/hooks/queries/project/use-get-project";
import { useTaskJob } from "@/hooks/queries/service/use-jobs";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import { useSharedDeviceMode } from "@/lib/shared-device";
import { formatTaskKey } from "@/lib/task-key";
import type { TaskPropertySlotProps } from "@/lib/task-property-slots";
import { JobCreateDialog } from "./job-create-dialog";
import { ServiceJobStatusBadge } from "./status";
import { jobLink } from "./unit-ui";

/**
 * The task sidebar's "Service job" property: the job this task is the card
 * of, or a way to make the task one. Hidden while Service is off.
 */
export function TaskJobProperty({
  task,
  layout,
  workspaceId,
  projectId,
}: TaskPropertySlotProps["sidebar"]) {
  const { t } = useTranslation();
  const { isEnabled } = useWorkspaceApps(workspaceId);
  const { canReadServiceJobs, canCreateServiceJobs } = useWorkspacePermission();
  const onDevice = useSharedDeviceMode();
  const enabled = isEnabled("service") && canReadServiceJobs() && !onDevice;
  const { data, isSuccess } = useTaskJob(workspaceId, task.id, enabled);
  const { data: project } = useGetProject({ id: projectId, workspaceId });
  const [creating, setCreating] = useState(false);
  const stack = layout === "stack";
  if (!enabled || !isSuccess) return null;
  const job = data.job;

  if (job) {
    const open = (
      <Button
        variant="ghost"
        size="sm"
        title={`${job.number} · ${job.customer.name}`}
        className="h-7 min-w-0 justify-start gap-1.5 px-1.5"
        render={jobLink(workspaceId, job.id)}
      >
        <Wrench aria-hidden className="size-3.5 text-muted-foreground" />
        <span className="shrink-0 font-mono text-xs">{job.number}</span>
      </Button>
    );
    if (!stack) return open;
    return (
      <div className="flex min-w-0 flex-col gap-1.5">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          {open}
          <ServiceJobStatusBadge status={job.status} />
        </div>
        <p className="truncate px-1.5 text-muted-foreground text-xs">
          {job.customer.name}
        </p>
      </div>
    );
  }

  if (!canCreateServiceJobs()) return null;
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        className={cn("h-7 justify-start gap-1.5 px-1.5", stack && "w-full")}
        onClick={() => setCreating(true)}
      >
        <Wrench aria-hidden className="size-3.5 text-muted-foreground" />
        <span className="font-semibold text-muted-foreground text-xs">
          {stack
            ? t("service:jobs.taskPanel.add")
            : t("service:jobs.taskPanel.title")}
        </span>
      </Button>
      <JobCreateDialog
        workspaceId={workspaceId}
        open={creating}
        onOpenChange={setCreating}
        defaults={{
          title: task.title,
          // A request from a unit's "report a problem" label.
          customerId: data.reportedUnit?.customerId,
          unitId: data.reportedUnit?.id,
          task: {
            id: task.id,
            key: project ? formatTaskKey(project.slug, task.number) : "",
          },
        }}
      />
    </>
  );
}

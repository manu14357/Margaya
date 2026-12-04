import { Lock, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { useTaskApprovals } from "@/hooks/queries/task-approval/use-task-approvals";
import { cn } from "@/lib/cn";
import type { TaskPropertySlotProps } from "@/lib/task-property-slots";
import TaskApprovalDialog from "./task-approval-dialog";

const STATE_KEYS = {
  none: "approvals:property.none",
  pending: "approvals:badge.awaiting",
  approved: "approvals:badge.approved",
  rejected: "approvals:badge.rejected",
  changes_requested: "approvals:badge.changesRequested",
} as const;

/**
 * The "Approval" row of the task properties sidebar: the task's approval
 * state (and lock), opening the approval dialog. Absent for people who can
 * neither request approval nor see one.
 */
export default function TaskApprovalProperty({
  task,
  layout,
  projectId,
}: TaskPropertySlotProps["sidebar"]) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const { data } = useTaskApprovals(task.id);
  if (!data) return null;
  if (data.state === "none" && !data.locked && !data.can.request) return null;

  const changed =
    data.state === "approved" && data.changedSinceApproval.length > 0;
  const label = changed
    ? t("approvals:badge.changed")
    : t(STATE_KEYS[data.state]);
  const Icon = data.locked ? Lock : ShieldCheck;

  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        title={t("approvals:property.label")}
        aria-label={`${t("approvals:property.label")}: ${label}${
          data.locked ? `, ${t("approvals:badge.locked")}` : ""
        }`}
        onClick={() => setOpen(true)}
        className={cn(
          "h-7 justify-start gap-1.5 px-1.5",
          layout === "stack" && "w-full",
        )}
      >
        <Icon className="size-3.5 text-muted-foreground" />
        <span
          className={cn(
            "max-w-40 truncate font-semibold text-xs",
            data.state === "none" && "text-muted-foreground",
            changed && "text-warning-foreground",
          )}
        >
          {label}
        </span>
        {data.locked && (
          <span className="text-muted-foreground text-xs">
            · {t("approvals:badge.locked")}
          </span>
        )}
      </Button>
      <TaskApprovalDialog
        open={open}
        onOpenChange={setOpen}
        taskId={task.id}
        projectId={projectId}
      />
    </>
  );
}

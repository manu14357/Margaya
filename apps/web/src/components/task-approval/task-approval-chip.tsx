import { Lock, ShieldCheck } from "lucide-react";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import {
  useApprovalSettings,
  useProjectApprovalSummary,
} from "@/hooks/queries/task-approval/use-task-approvals";
import { cn } from "@/lib/cn";
import { approvalBadge, lockedStatuses } from "@/lib/task-approval/state";
import type { TaskPropertySlotProps } from "@/lib/task-property-slots";

const VARIANT_CLASSES = {
  info: "border-info/30 bg-info/8 text-info-foreground",
  warning: "border-warning/30 bg-warning/8 text-warning-foreground",
  success: "border-success/30 bg-success/8 text-success-foreground",
  error: "border-destructive/30 bg-destructive/8 text-destructive-foreground",
} as const;

const chipClass =
  "inline-flex h-5.5 items-center gap-1 rounded border px-2 py-1 font-medium text-[10px]";

/**
 * A card's or row's approval chip ("Awaiting approval", "Approved",
 * "Changed since approval", ...) and a lock for tasks in a locking column.
 * Both come from one per-project query shared by every card; tasks without
 * approvals show nothing.
 */
export default function TaskApprovalChip({
  task,
  projectId,
}: TaskPropertySlotProps["cardChip"]) {
  const { t } = useTranslation();
  const { data: summary } = useProjectApprovalSummary(projectId);
  const { data: settings } = useApprovalSettings(projectId);
  const locked = useMemo(
    () => lockedStatuses(settings?.columns ?? []),
    [settings],
  );
  const row = summary?.get(task.id);
  const badge = row ? approvalBadge(row) : null;
  const isLocked = locked.has(task.status);
  if (!badge && !isLocked) return null;

  return (
    <>
      {badge && (
        <span className={cn(chipClass, VARIANT_CLASSES[badge.variant])}>
          <ShieldCheck className="size-3" aria-hidden />
          <span className="max-w-32 truncate">{t(badge.labelKey)}</span>
        </span>
      )}
      {isLocked && (
        <span
          className={cn(
            chipClass,
            "border-border/70 bg-muted/55 text-muted-foreground",
          )}
          title={t("approvals:badge.lockedHint")}
        >
          <Lock className="size-3" aria-hidden />
          <span>{t("approvals:badge.locked")}</span>
        </span>
      )}
    </>
  );
}

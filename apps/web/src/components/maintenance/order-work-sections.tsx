import { Camera, MessageSquare } from "lucide-react";
import { type ReactNode, useRef } from "react";
import { useTranslation } from "react-i18next";
import RecordHistory from "@/components/app-record/record-history";
import { TaskInspections } from "@/components/inspection/task-inspections";
import TaskActivityFeed from "@/components/intake/intake-activity-feed";
import TaskAttachments, {
  type TaskAttachmentsHandle,
} from "@/components/task/task-attachments";
import TaskDescription from "@/components/task/task-description";
import { Button } from "@/components/ui/button";
import type {
  MaintenanceOrder,
  OrderImpact,
  OrderStatus,
} from "@/fetchers/maintenance/maintenance";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { useSharedDeviceMode } from "@/lib/shared-device";
import { RecordSection, useMaintenanceLabels } from "./maintenance-common";

/**
 * The work itself, read and written on the order: the procedure, photos and
 * files, checklists and notes are the task's own, shown here so nobody has
 * to leave the order to do the job.
 */
export function OrderWorkSections({
  workspaceId,
  order,
  children,
}: {
  workspaceId: string;
  order: MaintenanceOrder;
  /** Between the work and the activity feed, which can be long. */
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const { canUpdateTasks } = useWorkspacePermission();
  const canEdit = canUpdateTasks();
  const photoInput = useRef<HTMLInputElement>(null);
  const attachments = useRef<TaskAttachmentsHandle>(null);
  const notes = useRef<HTMLDivElement>(null);

  const focusNotes = () => {
    const root = notes.current;
    root?.scrollIntoView({ block: "center", behavior: "smooth" });
    root
      ?.querySelector<HTMLElement>('[contenteditable="true"], textarea')
      ?.focus({ preventScroll: true });
  };

  return (
    <>
      <RecordSection
        id="order-description"
        title={t("maintenance:detail.description")}
        actions={
          canEdit ? (
            <>
              <input
                ref={photoInput}
                type="file"
                accept="image/*"
                multiple
                hidden
                onChange={(event) => {
                  attachments.current?.addFiles(
                    Array.from(event.target.files ?? []),
                  );
                  event.target.value = "";
                }}
              />
              <Button
                size="xs"
                variant="ghost"
                onClick={() => photoInput.current?.click()}
              >
                <Camera aria-hidden />
                {t("tasks:floorActions.photo")}
              </Button>
              <Button size="xs" variant="ghost" onClick={focusNotes}>
                <MessageSquare aria-hidden />
                {t("tasks:floorActions.comment")}
              </Button>
            </>
          ) : undefined
        }
      >
        <TaskDescription taskId={order.task.id} />
      </RecordSection>
      <TaskAttachments ref={attachments} taskId={order.task.id} />
      <TaskInspections
        taskId={order.task.id}
        projectId={order.task.projectId}
        workspaceId={workspaceId}
      />
      {children}
      <div ref={notes}>
        <TaskActivityFeed taskId={order.task.id} canComment={canEdit} />
      </div>
    </>
  );
}

/** Who raised, changed, started and closed the order, and when. */
export function OrderHistory({
  workspaceId,
  orderId,
}: {
  workspaceId: string;
  orderId: string;
}) {
  const { t } = useTranslation();
  const labels = useMaintenanceLabels();
  // Record history is not among a shared device's reads.
  if (useSharedDeviceMode()) return null;

  const fields: Record<string, string> = {
    status: t("maintenance:detail.status"),
    source: t("maintenance:detail.source"),
    severity: t("maintenance:detail.severity"),
    impact: t("maintenance:detail.impact"),
    workCenterId: t("maintenance:detail.workCenter"),
    extraWorkCenterIds: t("maintenance:detail.alsoDown"),
    registerItemId: t("maintenance:detail.asset"),
    plannedStart: t("maintenance:detail.plannedStart"),
    plannedEnd: t("maintenance:detail.plannedEnd"),
    actualStart: t("maintenance:detail.actualStart"),
    actualEnd: t("maintenance:detail.actualEnd"),
    suspectedFailureModeId: t("maintenance:detail.suspectedFailureMode"),
    actualFailureModeId: t("maintenance:detail.actualFailureMode"),
  };
  const values = (field: string, value: string): string | null => {
    switch (field) {
      case "status":
        return labels.status[value as OrderStatus] ?? null;
      case "impact":
        return labels.impact[value as OrderImpact] ?? null;
      case "source":
        return labels.source[value as keyof typeof labels.source] ?? null;
      case "severity":
        return labels.severity[value as keyof typeof labels.severity] ?? null;
      default:
        return null;
    }
  };
  return (
    <RecordHistory
      workspaceId={workspaceId}
      recordType="maintenance_order"
      recordId={orderId}
      describeField={(field) => fields[field] ?? null}
      describeValue={values}
    />
  );
}

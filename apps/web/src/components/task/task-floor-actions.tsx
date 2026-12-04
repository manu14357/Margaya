import { Camera, ChevronDown, MessageSquare, UserCheck } from "lucide-react";
import { useRef } from "react";
import { useTranslation } from "react-i18next";
import useAuth from "@/components/providers/auth-provider/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { useUpdateTaskAssignees } from "@/hooks/mutations/task/use-update-task-assignees";
import { useGetColumns } from "@/hooks/queries/column/use-get-columns";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { getStatusDisplayLabel } from "@/lib/i18n/domain";
import { isAssignedTo } from "@/lib/task-assignees";
import { toast } from "@/lib/toast";
import type Task from "@/types/task";
import TaskStatusPopover from "./task-status-popover";

type TaskFloorActionsProps = {
  task: Task;
  workspaceId: string;
  /** Moves focus to the comment composer. */
  onComment: () => void;
  /** Photos taken or picked, for the task's attachments. */
  onPhotos: (files: File[]) => void;
};

// The floor layout's quick actions: the four things a gloved hand does most
// on a task, as large buttons that need no hover, menu or swipe. Each shows
// only when the caller may do it (the API checks again).
const ACTION_CLASS = "h-12 min-w-0 flex-1 basis-[calc(50%-0.25rem)] text-base";

export default function TaskFloorActions({
  task,
  workspaceId,
  onComment,
  onPhotos,
}: TaskFloorActionsProps) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const photoInput = useRef<HTMLInputElement>(null);
  const { canUpdateTasks, canAssignTasks } = useWorkspacePermission();
  const { data: columns } = useGetColumns(task.projectId);
  const { mutateAsync: updateAssignees, isPending: assigning } =
    useUpdateTaskAssignees();

  const canEdit = canUpdateTasks();
  const canAssign = canAssignTasks() && Boolean(user?.id);
  if (!canEdit && !canAssign) return null;

  const column = columns?.find((col) => col.slug === task.status);
  const statusLabel = getStatusDisplayLabel(
    task.status,
    column?.name ?? task.status,
  );
  const assignedToMe = isAssignedTo(task, user?.id);

  const assignToMe = async () => {
    if (!user?.id || assignedToMe) return;
    try {
      await updateAssignees({
        taskId: task.id,
        projectId: task.projectId,
        workspaceId,
        add: [user.id],
      });
    } catch (error) {
      toast.error(
        error instanceof Error && error.message
          ? error.message
          : t("tasks:assignees.updateError"),
      );
    }
  };

  return (
    <section
      aria-label={t("tasks:floorActions.label")}
      className="flex flex-wrap gap-2"
    >
      {canEdit && (
        <TaskStatusPopover task={task}>
          <Button variant="outline" className={ACTION_CLASS}>
            <span className="truncate">
              {t("tasks:floorActions.status", { status: statusLabel })}
            </span>
            <ChevronDown aria-hidden />
          </Button>
        </TaskStatusPopover>
      )}
      {canAssign && (
        <Button
          variant="outline"
          className={ACTION_CLASS}
          disabled={assignedToMe}
          loading={assigning}
          onClick={() => void assignToMe()}
        >
          <UserCheck aria-hidden />
          <span className="truncate">
            {t(
              assignedToMe
                ? "tasks:floorActions.assignedToYou"
                : "tasks:floorActions.assignToMe",
            )}
          </span>
        </Button>
      )}
      {canEdit && (
        <Button variant="outline" className={ACTION_CLASS} onClick={onComment}>
          <MessageSquare aria-hidden />
          <span className="truncate">{t("tasks:floorActions.comment")}</span>
        </Button>
      )}
      {canEdit && (
        <>
          <Button
            variant="outline"
            className={ACTION_CLASS}
            onClick={() => photoInput.current?.click()}
          >
            <Camera aria-hidden />
            <span className="truncate">{t("tasks:floorActions.photo")}</span>
          </Button>
          <input
            ref={photoInput}
            type="file"
            accept="image/*"
            capture="environment"
            multiple
            hidden
            data-testid="floor-photo-input"
            onChange={(event) => {
              const files = Array.from(event.target.files ?? []);
              event.target.value = "";
              if (files.length > 0) onPhotos(files);
            }}
          />
        </>
      )}
    </section>
  );
}

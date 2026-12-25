import {
  AppWindow,
  Archive,
  CopyPlus,
  Ellipsis,
  Hash,
  Link as LinkIcon,
  QrCode,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useTopBarOverflowHost } from "@/components/common/header/top-bar-overflow";
import { QrCodeDialog } from "@/components/qr/qr-code-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/menu";
import type { SheetHeaderMenuItem } from "@/components/ui/sheet-header-bar";
import { useArchiveTask } from "@/hooks/mutations/task/use-archive-task";
import useGetProject from "@/hooks/queries/project/use-get-project";
import useGetTask from "@/hooks/queries/task/use-get-task";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { copyTaskKey, copyTaskLink } from "@/lib/copy-task-reference";
import { canOpenInNewWindow, openInNewWindow } from "@/lib/desktop-new-window";
import { formatTaskKey, shareableTaskUrl, taskPagePath } from "@/lib/task-key";
import { toastTaskArchived } from "@/lib/task-undo";
import { toast } from "@/lib/toast";
import useCopyTaskDialog from "@/store/copy-task-dialog";

type TaskActionsMenuProps = {
  taskId: string;
  /** The project the task is shown in; the task's own project wins once loaded. */
  projectId: string;
  workspaceId: string;
  /**
   * Header actions that did not fit the task panel's toolbar: the others
   * first, a destructive one (delete) last.
   */
  extraItems?: SheetHeaderMenuItem[];
  /** The panel header's icon buttons are square. */
  triggerSize?: "sm" | "icon-sm";
};

function extraItem(item: SheetHeaderMenuItem) {
  return (
    <DropdownMenuItem
      key={item.id}
      className="gap-2"
      variant={item.destructive ? "destructive" : undefined}
      disabled={item.disabled}
      onClick={item.onSelect}
    >
      {item.icon}
      {item.label}
    </DropdownMenuItem>
  );
}

/** The "⋯" menu of the task sheet and page: copy link or key, make a copy. */
export default function TaskActionsMenu({
  taskId,
  projectId,
  workspaceId,
  extraItems = [],
  triggerSize = "sm",
}: TaskActionsMenuProps) {
  const { t } = useTranslation();
  const { data: task } = useGetTask(taskId);
  const ownProjectId = task?.projectId ?? projectId;
  const { data: project } = useGetProject({
    id: ownProjectId,
    workspaceId,
  });
  const { canCreateTasks, canUpdateTasks } = useWorkspacePermission();
  const { mutateAsync: setArchived } = useArchiveTask();
  const openCopyDialog = useCopyTaskDialog((state) => state.open);
  const slug = project?.id === ownProjectId ? project.slug : undefined;
  // In a crowded top bar this menu also holds what the bar's own "More"
  // would, so the page shows one "…" rather than two side by side.
  const overflow = useTopBarOverflowHost();
  const [qrOpen, setQrOpen] = useState(false);
  const taskUrl = shareableTaskUrl({
    workspaceId,
    projectId: ownProjectId,
    taskId,
    slug,
    number: task?.number,
  });

  const archive = async () => {
    try {
      await setArchived({ taskId, projectId: ownProjectId, archived: true });
      toastTaskArchived({ taskId, projectId: ownProjectId }, { t });
    } catch (error) {
      toast.error(
        error instanceof Error && error.message
          ? error.message
          : t("tasks:archive.error"),
      );
    }
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size={triggerSize}
              className="text-foreground"
              aria-label={t("tasks:actions.moreActions")}
              title={t("tasks:actions.moreActions")}
            />
          }
        >
          <Ellipsis className="size-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48">
          {overflow && overflow.length > 0 && (
            <>
              {overflow.map((item) => (
                <DropdownMenuItem
                  key={item.id}
                  className="gap-2"
                  onClick={item.onSelect}
                >
                  {item.icon}
                  {item.label}
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
            </>
          )}
          {extraItems.some((item) => !item.destructive) && (
            <>
              {extraItems.filter((item) => !item.destructive).map(extraItem)}
              <DropdownMenuSeparator />
            </>
          )}
          {canOpenInNewWindow() && (
            <DropdownMenuItem
              className="gap-2"
              onClick={() =>
                openInNewWindow(
                  taskPagePath({
                    workspaceId,
                    projectId: ownProjectId,
                    taskId,
                  }),
                )
              }
            >
              <AppWindow className="size-4" />
              {t("common:actions.openInNewWindow")}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            className="gap-2"
            onClick={() =>
              void copyTaskLink(
                shareableTaskUrl({
                  workspaceId,
                  projectId: ownProjectId,
                  taskId,
                  slug,
                  number: task?.number,
                }),
                t,
              )
            }
          >
            <LinkIcon className="size-4" />
            {t("tasks:actions.copyLink")}
          </DropdownMenuItem>
          <DropdownMenuItem
            className="gap-2"
            disabled={!slug || task?.number == null}
            onClick={() => {
              if (slug && task)
                void copyTaskKey(formatTaskKey(slug, task.number), t);
            }}
          >
            <Hash className="size-4" />
            {t("tasks:actions.copyKey")}
          </DropdownMenuItem>
          <DropdownMenuItem
            className="gap-2"
            disabled={!task}
            onClick={() => setQrOpen(true)}
          >
            <QrCode className="size-4" />
            {t("common:qr.action")}
          </DropdownMenuItem>
          {canCreateTasks() && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="gap-2"
                disabled={!task}
                onClick={() =>
                  openCopyDialog({
                    taskId,
                    projectId: ownProjectId,
                    workspaceId,
                  })
                }
              >
                <CopyPlus className="size-4" />
                {t("tasks:actions.makeCopy")}
              </DropdownMenuItem>
            </>
          )}
          {/* An archived task says so in its banner, with Restore there. */}
          {canUpdateTasks() && task && !task.archivedAt && (
            <DropdownMenuItem className="gap-2" onClick={() => void archive()}>
              <Archive className="size-4" />
              {t("tasks:actions.archive")}
            </DropdownMenuItem>
          )}
          {extraItems.some((item) => item.destructive) && (
            <>
              <DropdownMenuSeparator />
              {extraItems.filter((item) => item.destructive).map(extraItem)}
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <QrCodeDialog
        open={qrOpen}
        onOpenChange={setQrOpen}
        target={
          task
            ? {
                kind: "task",
                url: taskUrl,
                title: task.title,
                taskKey:
                  slug && task.number != null
                    ? formatTaskKey(slug, task.number)
                    : null,
              }
            : null
        }
      />
    </>
  );
}

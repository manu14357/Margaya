import { Link } from "@tanstack/react-router";
import { CircleAlert, Link2, Plus, X } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useUnlinkRecordTask } from "@/hooks/mutations/app-record/use-app-record-mutations";
import { useRecordTasks } from "@/hooks/queries/app-record/use-app-record";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import { getStatusDisplayLabel } from "@/lib/i18n/domain";
import { toast } from "@/lib/toast";
import CreateTaskFromRecordDialog from "./create-task-from-record-dialog";
import RecordTaskLinkPicker from "./record-task-link-picker";

type RecordTasksPanelProps = {
  workspaceId: string;
  /** The app record type, for example quality_issue. */
  recordType: string;
  recordId: string;
  /**
   * The caller holds the record type's update permission (the app knows its
   * own capability). The API checks it again; this only hides the buttons.
   */
  canEdit?: boolean;
  /** Prefills the title of "Create task", for example the record's number. */
  defaultTaskTitle?: string;
  /**
   * The record is closed or archived: its task links are read-only, so
   * "Link task", "Create task" and unlink are hidden.
   */
  closed?: boolean;
  /**
   * The task the record itself runs on (an NCR's or an order's own task),
   * listed first. It is not a link, so it can't be unlinked here.
   */
  ownTask?: RecordOwnTask | null;
};

export type RecordOwnTask = {
  id: string;
  projectId: string;
  key: string;
  title: string;
  status?: string | null;
  statusName?: string | null;
  projectName?: string | null;
};

type Row = {
  taskId: string;
  projectId: string;
  key: string;
  title: string;
  status: string | null;
  statusName: string | null;
  projectName: string | null;
  archived: boolean;
  kind: "own" | "created_from" | "related";
};

/**
 * The tasks linked to an app record, with "Link task", "Create task" and
 * unlink. The record owns its status; linked tasks carry the discussion,
 * assignment and approvals.
 */
export default function RecordTasksPanel({
  workspaceId,
  recordType,
  recordId,
  canEdit = true,
  defaultTaskTitle = "",
  closed = false,
  ownTask = null,
}: RecordTasksPanelProps) {
  const { t } = useTranslation();
  const ref = { workspaceId, recordType, recordId };
  const { data, isLoading, isError, refetch } = useRecordTasks(ref);
  const unlink = useUnlinkRecordTask(ref);
  const { canUpdateTasks, canCreateTasks, isCheckingPermissions } =
    useWorkspacePermission();
  const [picking, setPicking] = useState(false);
  const [creating, setCreating] = useState(false);
  const tasks = data?.tasks ?? [];
  const mayLink =
    canEdit && !closed && !isCheckingPermissions && canUpdateTasks();
  const mayCreate =
    canEdit && !closed && !isCheckingPermissions && canCreateTasks();
  const rows: Row[] = [
    ...(ownTask
      ? [
          {
            taskId: ownTask.id,
            projectId: ownTask.projectId,
            key: ownTask.key,
            title: ownTask.title,
            status: ownTask.status ?? null,
            statusName: ownTask.statusName ?? null,
            projectName: ownTask.projectName ?? null,
            archived: false,
            kind: "own" as const,
          },
        ]
      : []),
    ...tasks
      .filter((task) => task.taskId !== ownTask?.id)
      .map((task) => ({
        taskId: task.taskId,
        projectId: task.projectId,
        key: task.key,
        title: task.title,
        status: task.status,
        statusName: task.statusName,
        projectName: task.projectName,
        archived: task.archived,
        kind: task.role,
      })),
  ];

  const handleUnlink = (task: Row) =>
    unlink.mutate(task.taskId, {
      onSuccess: () => toast.success(t("records:tasks.unlinked")),
      onError: () => toast.error(t("records:tasks.unlinkError")),
    });

  return (
    <section
      aria-labelledby={`record-tasks-${recordId}`}
      className="flex flex-col gap-2"
    >
      <div className="flex items-center justify-between gap-2">
        <h3 id={`record-tasks-${recordId}`} className="font-semibold text-sm">
          {t("records:tasks.title")}
        </h3>
        <div className="flex items-center gap-1">
          {mayLink && (
            <Button
              variant="ghost"
              size="xs"
              className="gap-1"
              onClick={() => setPicking(true)}
            >
              <Link2 aria-hidden className="size-3" />
              {t("records:tasks.link")}
            </Button>
          )}
          {mayCreate && (
            <Button
              variant="ghost"
              size="xs"
              className="gap-1"
              onClick={() => setCreating(true)}
            >
              <Plus aria-hidden className="size-3" />
              {t("records:tasks.create")}
            </Button>
          )}
        </div>
      </div>

      {isLoading ? (
        <div className="flex flex-col gap-1.5" aria-busy="true">
          <Skeleton className="h-11 w-full" />
          <Skeleton className="h-11 w-full" />
        </div>
      ) : isError ? (
        <Alert variant="error">
          <CircleAlert aria-hidden />
          <AlertDescription className="text-foreground">
            {t("records:tasks.loadError")}
          </AlertDescription>
          <AlertAction>
            <Button variant="outline" size="sm" onClick={() => refetch()}>
              {t("records:tasks.retry")}
            </Button>
          </AlertAction>
        </Alert>
      ) : rows.length === 0 ? (
        <div className="rounded-lg border border-dashed px-3 py-2.5 text-sm">
          <p>{t("records:tasks.empty")}</p>
          {(mayLink || mayCreate) && (
            <p className="text-muted-foreground text-xs">
              {t("records:tasks.emptyHint")}
            </p>
          )}
        </div>
      ) : (
        <ul className="flex flex-col divide-y divide-border rounded-lg border bg-card">
          {rows.map((task) => (
            <li key={task.taskId} className="flex items-center gap-2 px-3 py-2">
              <div className="min-w-0 flex-1">
                <Link
                  to="/dashboard/workspace/$workspaceId/project/$projectId/task/$taskId"
                  params={{
                    workspaceId,
                    projectId: task.projectId,
                    taskId: task.taskId,
                  }}
                  className="flex min-w-0 items-baseline gap-2 rounded-sm text-sm hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                    {task.key}
                  </span>
                  <span
                    className={cn(
                      "line-clamp-2 min-w-0 break-words font-medium",
                      task.archived && "text-muted-foreground line-through",
                    )}
                  >
                    {task.title}
                  </span>
                </Link>
                <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-muted-foreground text-xs">
                  {task.status && (
                    <Badge
                      variant="outline"
                      size="sm"
                      className="max-w-40 truncate"
                    >
                      {getStatusDisplayLabel(
                        task.status,
                        task.statusName ?? undefined,
                      )}
                    </Badge>
                  )}
                  <span className="min-w-0 truncate">
                    {[
                      task.kind === "own"
                        ? t("records:tasks.ownTask")
                        : task.kind === "created_from"
                          ? t("records:tasks.createdFrom")
                          : null,
                      task.projectName,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </p>
              </div>
              {mayLink && task.kind !== "own" && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="shrink-0 text-muted-foreground"
                  aria-label={t("records:tasks.unlink", { key: task.key })}
                  title={t("records:tasks.unlink", { key: task.key })}
                  disabled={unlink.isPending}
                  onClick={() => handleUnlink(task)}
                >
                  <X aria-hidden />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}

      {mayLink && (
        <RecordTaskLinkPicker
          open={picking}
          onOpenChange={setPicking}
          recordRef={ref}
          linkedTaskIds={rows.map((task) => task.taskId)}
        />
      )}
      {mayCreate && (
        <CreateTaskFromRecordDialog
          open={creating}
          onOpenChange={setCreating}
          recordRef={ref}
          defaultTitle={defaultTaskTitle}
        />
      )}
    </section>
  );
}

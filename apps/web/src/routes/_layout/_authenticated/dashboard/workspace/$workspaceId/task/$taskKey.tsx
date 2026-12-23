import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import WorkspaceLayout from "@/components/common/workspace-layout";
import PageTitle from "@/components/page-title";
import { TaskLoadProblem } from "@/components/task/task-load-problem";
import { TaskDetailsSkeleton } from "@/components/task/task-page-skeleton";
import useGetTaskByKey from "@/hooks/queries/task/use-get-task-by-key";

// A readable task link (…/task/WEB-12): resolves the key in this workspace
// and replaces itself with the task's page. Id links keep their own route.
export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/task/$taskKey",
)({
  component: TaskKeyRedirect,
});

function TaskKeyRedirect() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { workspaceId, taskKey } = Route.useParams();
  const {
    data: task,
    error,
    isError,
    refetch,
  } = useGetTaskByKey(workspaceId, taskKey);

  useEffect(() => {
    if (!task) return;
    navigate({
      to: "/dashboard/workspace/$workspaceId/project/$projectId/task/$taskId",
      params: { workspaceId, projectId: task.projectId, taskId: task.id },
      replace: true,
    });
  }, [task, navigate, workspaceId]);

  if (isError) {
    return (
      <WorkspaceLayout title={taskKey.toUpperCase()}>
        <PageTitle title={taskKey.toUpperCase()} hideAppName />
        <TaskLoadProblem
          error={error}
          onRetry={() => void refetch()}
          description={t("tasks:readableLink.notFound", {
            key: taskKey.toUpperCase(),
          })}
          backLabel={t("tasks:readableLink.goHome")}
          onBack={() =>
            navigate({
              to: "/dashboard/workspace/$workspaceId",
              params: { workspaceId },
            })
          }
        />
      </WorkspaceLayout>
    );
  }

  return (
    <WorkspaceLayout title={taskKey.toUpperCase()}>
      <PageTitle title={t("tasks:common.loadingTask")} hideAppName />
      <TaskDetailsSkeleton className="mx-auto w-full max-w-3xl px-4 pt-5 sm:px-6" />
    </WorkspaceLayout>
  );
}

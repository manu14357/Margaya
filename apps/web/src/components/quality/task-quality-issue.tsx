import { Link } from "@tanstack/react-router";
import { ShieldCheck } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { useTaskIssue } from "@/hooks/queries/quality/use-quality";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import type { TaskPropertySlotProps } from "@/lib/task-property-slots";
import { IssueFormDialog } from "./issue-form-dialog";

/**
 * The task sidebar's NCR: the task's own nonconformance report, or "Open
 * an NCR" for people who may. Nothing at all while the Quality app is off,
 * so workspaces without it see no change and make no request.
 */
export default function TaskQualityIssue({
  task,
  layout,
  workspaceId,
}: TaskPropertySlotProps["sidebar"]) {
  const { t } = useTranslation();
  const apps = useWorkspaceApps(workspaceId);
  const on = apps.isEnabled("quality");
  const { canReadQualityIssues, canCreateQualityIssues } =
    useWorkspacePermission();
  const readable = on && canReadQualityIssues();
  const { data, isError } = useTaskIssue(workspaceId, task.id, readable);
  const [opening, setOpening] = useState(false);
  if (!readable) return null;
  const issue = data?.issue ?? null;
  if (!issue && !isError && !canCreateQualityIssues()) return null;

  return (
    <div className="flex min-w-0 items-center gap-1.5 px-1.5 text-sm">
      <ShieldCheck
        aria-hidden
        className="size-3.5 shrink-0 text-muted-foreground"
      />
      {/* The properties sidebar ("stack") labels the row itself. */}
      {layout === "row" && (
        <span className="shrink-0 text-muted-foreground text-xs">
          {t("quality:task.title")}
        </span>
      )}
      {isError ? (
        <span role="alert" className="text-destructive text-xs">
          {t("quality:task.loadError")}
        </span>
      ) : issue ? (
        <Link
          to="/dashboard/workspace/$workspaceId/quality/issues/$issueId"
          params={{ workspaceId, issueId: issue.id }}
          className={cn(
            "truncate rounded-sm text-xs hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            issue.closedAt && "text-muted-foreground",
          )}
        >
          {issue.closedAt
            ? t("quality:task.closedIssue", { number: issue.number })
            : t("quality:task.openIssue", { number: issue.number })}
        </Link>
      ) : data ? (
        <>
          <Button
            variant="ghost"
            size="xs"
            className="-ms-1 px-1 font-semibold text-muted-foreground"
            onClick={() => setOpening(true)}
          >
            {t("quality:task.open")}
          </Button>
          <IssueFormDialog
            workspaceId={workspaceId}
            taskId={task.id}
            open={opening}
            onOpenChange={setOpening}
          />
        </>
      ) : null}
    </div>
  );
}

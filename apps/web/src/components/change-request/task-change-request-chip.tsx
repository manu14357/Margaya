import { GitPullRequestArrow } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useTaskChangeRequest } from "@/hooks/queries/change-request/use-change-requests";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import type { TaskPropertySlotProps } from "@/lib/task-property-slots";
import { StageChip } from "./change-request-ui";

/**
 * The task sidebar's change request: its number and stage. Nothing for a
 * plain task, while the Items app is off, or without change_request:read.
 */
export default function TaskChangeRequestChip({
  task,
  layout,
  workspaceId,
}: TaskPropertySlotProps["sidebar"]) {
  const { t } = useTranslation();
  const apps = useWorkspaceApps(workspaceId);
  const { canReadChangeRequests } = useWorkspacePermission();
  const readable = apps.isEnabled("items") && canReadChangeRequests();
  const { data } = useTaskChangeRequest(workspaceId, task.id, readable);
  const changeRequest = data?.changeRequest ?? null;
  if (!readable || !changeRequest) return null;
  return (
    <div
      title={t("changeRequests:task.title")}
      className={cn(
        "flex h-7 min-w-0 items-center gap-1.5 px-1.5 text-xs",
        layout === "stack" && "w-full",
      )}
    >
      <GitPullRequestArrow
        aria-hidden
        className="size-3.5 shrink-0 text-muted-foreground"
      />
      <span className="sr-only">{t("changeRequests:task.title")}</span>
      <span className="font-mono font-semibold">{changeRequest.number}</span>
      <StageChip stage={changeRequest.stage} />
    </div>
  );
}

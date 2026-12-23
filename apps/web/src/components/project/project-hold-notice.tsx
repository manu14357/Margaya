import { PauseCircle } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useCostDate } from "@/components/costing/use-cost-date";
import { Button } from "@/components/ui/button";
import { useHoldProject } from "@/hooks/mutations/project/use-hold-project";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";

type ProjectHoldNoticeProps = {
  project:
    | {
        id: string;
        workspaceId: string;
        heldAt?: string | null;
        holdReason?: string | null;
      }
    | null
    | undefined;
};

/**
 * The strip under a held project's header: why work stopped and since
 * when, and Resume for people who may hold projects. A held project takes
 * no new time; everything else keeps working.
 */
export default function ProjectHoldNotice({ project }: ProjectHoldNoticeProps) {
  const { t } = useTranslation();
  const { day } = useCostDate();
  const { canHoldProjects, isCheckingPermissions } = useWorkspacePermission();
  const hold = useHoldProject();

  if (!project?.heldAt) return null;
  const canResume = !isCheckingPermissions && canHoldProjects();
  const since = day(project.heldAt);

  const resume = () =>
    hold.mutate(
      { projectId: project.id, workspaceId: project.workspaceId, held: false },
      {
        onSuccess: () => toast.success(t("costing:hold.resumed")),
        onError: (failure) =>
          toast.error(failure.message || t("costing:hold.error")),
      },
    );

  return (
    <div
      role="status"
      className="flex items-start gap-2 border-border/80 border-b bg-warning/8 px-3 py-1.5 text-xs sm:items-center sm:gap-3 sm:px-4 dark:bg-warning/12"
    >
      <PauseCircle
        className="mt-px size-3.5 shrink-0 text-warning-foreground sm:mt-0"
        aria-hidden
      />
      <span
        className="line-clamp-3 min-w-0 flex-1 break-words sm:line-clamp-2"
        title={project.holdReason ?? undefined}
      >
        <span className="font-medium">
          {t("costing:hold.banner", { date: since })}
        </span>
        <span className="text-muted-foreground">
          {" "}
          {t("costing:hold.noTime")}
        </span>
        {project.holdReason ? (
          <span className="text-muted-foreground">
            {" "}
            {t("costing:hold.reasonShown", { reason: project.holdReason })}
          </span>
        ) : null}
      </span>
      {canResume && (
        <Button
          variant="outline"
          size="xs"
          className="shrink-0"
          loading={hold.isPending}
          onClick={resume}
        >
          {t("costing:hold.resume")}
        </Button>
      )}
    </div>
  );
}

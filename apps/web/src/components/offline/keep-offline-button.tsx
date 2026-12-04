import { CloudCheck, CloudDownload } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/menu";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/cn";
import { setProjectKept, useOfflineTasks } from "@/lib/offline-tasks/runtime";
import { toast } from "@/lib/toast";

type KeepOfflineProject = {
  projectId: string;
  workspaceId: string;
  name: string;
};

/** Whether the signed-in person keeps this project on the device. */
export function useProjectKeptOffline(projectId: string) {
  const { enabled, kept } = useOfflineTasks();
  return {
    available: enabled,
    kept: kept.some(
      (project) => project.projectId === projectId && project.pinned,
    ),
  };
}

/**
 * "Keep available offline": the project's board, tasks and inspection
 * checklists stay on this device for when the connection drops. Not shown
 * where offline storage is off (shared devices, browsers without storage).
 */
export function KeepOfflineButton({
  project,
  variant = "button",
  className,
}: {
  project: KeepOfflineProject;
  /** `menu-item` renders inside a DropdownMenu. */
  variant?: "button" | "menu-item";
  className?: string;
}) {
  const { t } = useTranslation();
  const { available, kept } = useProjectKeptOffline(project.projectId);
  if (!available) return null;

  const label = kept ? t("offline:keep.stop") : t("offline:keep.start");
  const toggle = () => {
    void setProjectKept(project, !kept).then(() =>
      toast.success(
        kept
          ? t("offline:keep.stopped", { name: project.name })
          : t("offline:keep.started", { name: project.name }),
      ),
    );
  };

  if (variant === "menu-item") {
    const Icon = kept ? CloudCheck : CloudDownload;
    return (
      <DropdownMenuItem
        className={cn("h-7 cursor-pointer items-start text-sm", className)}
        onClick={toggle}
      >
        <Icon className="text-muted-foreground" />
        <span>{label}</span>
      </DropdownMenuItem>
    );
  }

  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={t("offline:keep.start")}
            aria-pressed={kept}
            onClick={toggle}
            className={cn("text-muted-foreground", className)}
          >
            {kept ? (
              <CloudCheck className="size-3.5 text-foreground" />
            ) : (
              <CloudDownload className="size-3.5" />
            )}
          </Button>
        </TooltipTrigger>
        <TooltipContent>
          {kept ? t("offline:keep.marker") : t("offline:keep.start")}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/** The small "available offline" mark next to a kept project's name. */
export function KeptOfflineMarker({
  projectId,
  className,
}: {
  projectId: string;
  className?: string;
}) {
  const { t } = useTranslation();
  const { kept } = useProjectKeptOffline(projectId);
  if (!kept) return null;
  return (
    <CloudCheck
      className={cn("size-3 shrink-0 text-muted-foreground", className)}
      role="img"
      aria-label={t("offline:keep.marker")}
    />
  );
}

import { Link, useNavigate } from "@tanstack/react-router";
import {
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  Plus,
  TriangleAlert,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { AssetSelect } from "@/components/asset-register/asset-select";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useCreateInspection } from "@/hooks/mutations/inspection/use-inspection-mutations";
import { useTaskAssets } from "@/hooks/queries/asset-register/use-assets";
import {
  useInspectionChecklists,
  useTaskInspections,
} from "@/hooks/queries/inspection/use-inspections";
import { useProjectFeatures } from "@/hooks/use-project-features";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDateTime } from "@/lib/format";
import { toast } from "@/lib/toast";
import { InspectionResultBadge, inspectionError } from "./inspection-badges";

type TaskInspectionsProps = {
  taskId: string;
  projectId: string;
  workspaceId: string;
};

function AddInspection({
  taskId,
  projectId,
  workspaceId,
  onDone,
}: TaskInspectionsProps & { onDone: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { data: checklists, isPending } = useInspectionChecklists(projectId);
  const create = useCreateInspection(taskId);
  const [checklistId, setChecklistId] = useState<string | null>(null);
  const chosen = checklistId ?? checklists?.[0]?.id ?? null;
  const { canReadAssets, canUpdateAssets } = useWorkspacePermission();
  // Picking a run's asset needs asset:update, like linking one to the task.
  const canPickAsset = canReadAssets() && canUpdateAssets();
  const { data: taskAssets } = useTaskAssets(taskId, canPickAsset);
  // The task's only linked asset is the likely one inspected.
  const [assetId, setAssetId] = useState<string | null | undefined>(undefined);
  const chosenAsset =
    assetId === undefined
      ? taskAssets?.length === 1
        ? (taskAssets[0]?.id ?? null)
        : null
      : assetId;

  if (isPending) return null;
  if (!checklists || checklists.length === 0) {
    return (
      <p className="px-2 py-1 text-muted-foreground text-sm">
        {t("inspections:task.noChecklists")}
      </p>
    );
  }

  const add = (start: boolean) => {
    if (!chosen) return;
    create.mutate(
      {
        checklistId: chosen,
        start,
        ...(canPickAsset ? { assetId: chosenAsset } : {}),
      },
      {
        onSuccess: (run) => {
          onDone();
          if (start) {
            navigate({
              to: "/dashboard/workspace/$workspaceId/project/$projectId/inspections/$runId",
              params: { workspaceId, projectId: run.projectId, runId: run.id },
            });
          }
        },
        onError: (error) =>
          toast.error(inspectionError(error, t("inspections:task.addError"))),
      },
    );
  };

  return (
    <div className="flex flex-wrap items-center gap-2 px-2 py-1">
      <Select
        value={chosen ?? ""}
        onValueChange={(value) => setChecklistId(value ?? null)}
      >
        <SelectTrigger
          className="min-h-11 min-w-48 flex-1 sm:min-h-9"
          aria-label={t("inspections:task.checklist")}
        >
          <SelectValue>
            {checklists.find((checklist) => checklist.id === chosen)?.name}
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          {checklists.map((checklist) => (
            <SelectItem key={checklist.id} value={checklist.id}>
              {checklist.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {canPickAsset && (
        <AssetSelect
          workspaceId={workspaceId}
          projectId={projectId}
          value={chosenAsset}
          onChange={setAssetId}
          label={t("assets:inspection.asset")}
          className="min-h-11 min-w-48 flex-1 sm:min-h-9"
        />
      )}
      <Button
        className="min-h-11 sm:min-h-9"
        loading={create.isPending}
        onClick={() => add(true)}
      >
        {t("inspections:task.startNow")}
      </Button>
      <Button
        variant="outline"
        className="min-h-11 sm:min-h-9"
        disabled={create.isPending}
        onClick={() => add(false)}
      >
        {t("inspections:task.addForLater")}
      </Button>
    </div>
  );
}

/**
 * "Inspections" on the task detail: the task's checklist runs with their
 * results, and where a follow-up task came from. Rendered only with the
 * project's Inspections feature on.
 */
export function TaskInspections({
  taskId,
  projectId,
  workspaceId,
}: TaskInspectionsProps) {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(true);
  const [adding, setAdding] = useState(false);
  const { isEnabled } = useProjectFeatures({ projectId, workspaceId });
  const { canUpdateTasks } = useWorkspacePermission();
  const enabled = isEnabled("inspections");
  const { data } = useTaskInspections(taskId, enabled);
  const canAdd = canUpdateTasks();

  if (!enabled || !data) return null;
  const runs = data.runs;
  const origin = data.followUpOf;
  if (runs.length === 0 && !origin && !canAdd) return null;

  return (
    <Collapsible open={isOpen} onOpenChange={setIsOpen} className="w-full">
      <div className="flex items-center gap-1.5">
        <CollapsibleTrigger asChild>
          <button
            type="button"
            className="flex items-center gap-1 text-muted-foreground text-sm transition-colors hover:text-foreground pointer-coarse:min-h-11"
          >
            {isOpen ? (
              <ChevronDown className="size-4" />
            ) : (
              <ChevronRight className="size-4" />
            )}
            <span>{t("inspections:task.title")}</span>
          </button>
        </CollapsibleTrigger>
        {runs.length > 0 && (
          <span className="text-muted-foreground text-xs">{runs.length}</span>
        )}
        {canAdd && (
          <Button
            variant="ghost"
            size="icon-xs"
            className="ml-auto"
            aria-label={t("inspections:task.add")}
            aria-expanded={adding}
            onClick={() => {
              setIsOpen(true);
              setAdding((value) => !value);
            }}
          >
            <Plus className="size-3.5" />
          </Button>
        )}
      </div>

      <CollapsibleContent>
        {origin && (
          <Link
            to="/dashboard/workspace/$workspaceId/project/$projectId/inspections/$runId"
            params={{
              workspaceId,
              projectId: origin.task.projectId,
              runId: origin.runId,
            }}
            className="mt-1 flex items-start gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent"
          >
            <TriangleAlert
              aria-hidden
              className="mt-0.5 size-4 shrink-0 text-destructive"
            />
            <span>
              {t("inspections:task.followUpOf", {
                item: origin.itemLabel,
                checklist: origin.checklistName,
                task: origin.task.key,
              })}
            </span>
          </Link>
        )}
        {adding && (
          <AddInspection
            taskId={taskId}
            projectId={projectId}
            workspaceId={workspaceId}
            onDone={() => setAdding(false)}
          />
        )}
        {runs.length === 0 && !adding && canAdd && (
          <p className="px-2 py-1 text-muted-foreground text-sm">
            {t("inspections:task.empty")}
          </p>
        )}
        <ul className="mt-1 flex flex-col">
          {runs.map((run) => (
            <li key={run.id}>
              <Link
                to="/dashboard/workspace/$workspaceId/project/$projectId/inspections/$runId"
                params={{
                  workspaceId,
                  projectId: run.projectId,
                  runId: run.id,
                }}
                className="flex min-h-11 items-center gap-2 rounded-md px-2 py-1 text-sm hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring sm:min-h-9"
              >
                <ClipboardCheck
                  aria-hidden
                  className="size-4 shrink-0 text-muted-foreground"
                />
                <span className="min-w-0 flex-1 truncate">
                  {run.checklistName}
                  {run.completedAt && (
                    <span className="text-muted-foreground">
                      {" · "}
                      {formatDateTime(run.completedAt)}
                      {run.performer ? ` · ${run.performer.name}` : ""}
                    </span>
                  )}
                </span>
                <InspectionResultBadge run={run} />
              </Link>
            </li>
          ))}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  );
}

export default TaskInspections;

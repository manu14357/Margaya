import { useNavigate } from "@tanstack/react-router";
import { ClipboardX } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import type { InspectionRun } from "@/fetchers/inspection/inspection";
import { useCreateIssueFromInspection } from "@/hooks/mutations/quality/use-quality-mutations";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import { errorText } from "./quality-states";

/**
 * Opens the NCR for a finished inspection with failed items. One NCR per
 * inspection: when it already has one, the API returns that and this opens
 * it, so a second press never makes a duplicate.
 */
export function InspectionNcr({
  workspaceId,
  run,
}: {
  workspaceId: string;
  run: InspectionRun;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const on = useWorkspaceApps(workspaceId).isEnabled("quality");
  const { canCreateQualityIssues } = useWorkspacePermission();
  const create = useCreateIssueFromInspection(workspaceId);
  if (run.status !== "completed" || run.failedCount === 0) return null;
  if (!on || !canCreateQualityIssues()) return null;

  const open = async () => {
    try {
      const { issue, created } = await create.mutateAsync({ runId: run.id });
      toast.success(
        created
          ? t("inspections:run.ncrOpened", { number: issue.number })
          : t("inspections:run.ncrExisting", { number: issue.number }),
      );
      void navigate({
        to: "/dashboard/workspace/$workspaceId/quality/issues/$issueId",
        params: { workspaceId, issueId: issue.id },
      });
    } catch (caught) {
      toast.error(errorText(caught, t("inspections:run.ncrError")));
    }
  };

  return (
    <div className="flex flex-col gap-3 rounded-xl border bg-card p-4 sm:flex-row sm:items-center">
      <p className="min-w-0 flex-1 text-sm">
        {t("inspections:run.openNcrHint")}
      </p>
      <Button
        className="min-h-11 gap-2"
        loading={create.isPending}
        onClick={() => void open()}
      >
        <ClipboardX aria-hidden className="size-4" />
        {t("inspections:run.openNcr")}
      </Button>
    </div>
  );
}

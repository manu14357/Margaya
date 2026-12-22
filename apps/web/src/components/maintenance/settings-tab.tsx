import { Link } from "@tanstack/react-router";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import { NotifyGroupsSection } from "@/components/notify-group/notify-groups-section";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { useUpdateMaintenanceSettings } from "@/hooks/mutations/maintenance/use-maintenance-mutations";
import { useMaintenanceSettings } from "@/hooks/queries/maintenance/use-maintenance";
import useGetProjects from "@/hooks/queries/project/use-get-projects";
import { cn } from "@/lib/cn";
import { toast } from "@/lib/toast";
import {
  errorText,
  LoadError,
  OptionSelect,
  RowsSkeleton,
} from "./maintenance-common";

/** The project floor requests land in; none turns floor requests off. */
export function SettingsTab({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const selectId = useId();
  const headingId = useId();
  const settings = useMaintenanceSettings(workspaceId);
  const { data: projects } = useGetProjects({ workspaceId });
  const save = useUpdateMaintenanceSettings(workspaceId);

  if (settings.isPending) return <RowsSkeleton rows={2} />;
  if (settings.isError)
    return <LoadError onRetry={() => void settings.refetch()} />;

  const options = (projects ?? [])
    .filter(
      (project) =>
        !project.archivedAt || project.id === settings.data.requestProjectId,
    )
    .map((project) => ({ value: project.id, label: project.name }));

  const onChange = (requestProjectId: string | null) =>
    save.mutate(
      { requestProjectId },
      {
        onSuccess: () =>
          toast.success(
            requestProjectId
              ? t("maintenance:settings.requestsOn")
              : t("maintenance:settings.requestsOff"),
          ),
        onError: (caught) =>
          toast.error(errorText(caught, t("maintenance:settings.saveError"))),
      },
    );

  const on = Boolean(settings.data.requestProjectId);

  return (
    <div className="mx-auto w-full max-w-3xl space-y-4 p-4 sm:p-6">
      <section
        aria-labelledby={headingId}
        className="space-y-3 rounded-lg border border-border bg-card p-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id={headingId} className="font-semibold text-sm">
            {t("maintenance:settings.floorReports")}
          </h2>
          <Badge variant="outline" className="gap-1.5 font-medium">
            <span
              aria-hidden
              className={cn(
                "size-1.5 rounded-full",
                on ? "bg-(--status-completed)" : "bg-(--status-backlog)",
              )}
            />
            {on
              ? t("maintenance:settings.floorReportsOn")
              : t("maintenance:settings.floorReportsOff")}
          </Badge>
        </div>
        <p className="text-muted-foreground text-sm">
          {t("maintenance:settings.requestProjectHint")}
        </p>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={selectId}>
            {t("maintenance:settings.requestProject")}
          </Label>
          <OptionSelect
            id={selectId}
            className="sm:max-w-sm"
            value={settings.data.requestProjectId}
            onChange={onChange}
            disabled={save.isPending}
            noneLabel={t("maintenance:settings.requestsOffOption")}
            options={options}
          />
        </div>
        {on && (
          <p className="text-muted-foreground text-xs">
            {t("maintenance:settings.floorLinkHint")}{" "}
            <Link
              to="/dashboard/workspace/$workspaceId/maintenance/request"
              params={{ workspaceId }}
              className="rounded-sm text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {t("maintenance:actions.report")}
            </Link>
          </p>
        )}
      </section>
      <NotifyGroupsSection
        workspaceId={workspaceId}
        topic="maintenance_order"
      />
    </div>
  );
}

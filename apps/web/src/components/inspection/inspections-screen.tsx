import { Link } from "@tanstack/react-router";
import { ClipboardCheck, Download, Settings } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { TopBarLabel } from "@/components/common/header/top-bar-label";
import ProjectLayout from "@/components/common/project-layout";
import PageTitle from "@/components/page-title";
import ProjectFeatureGate from "@/components/project/project-feature-gate";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  exportProjectInspections,
  type InspectionRunFilters,
} from "@/fetchers/inspection/inspection";
import {
  useInspectionChecklists,
  useProjectInspections,
} from "@/hooks/queries/inspection/use-inspections";
import useGetProject from "@/hooks/queries/project/use-get-project";
import { useGetActiveWorkspaceUsers } from "@/hooks/queries/workspace-users/use-get-active-workspace-users";
import { useProjectFeatures } from "@/hooks/use-project-features";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDateTime, formatNumber } from "@/lib/format";
import { saveFile } from "@/lib/save-file";
import { useSharedDeviceMode } from "@/lib/shared-device";
import { toast } from "@/lib/toast";
import { InspectionResultBadge, inspectionError } from "./inspection-badges";

type ScreenProps = { workspaceId: string; projectId: string };

const ALL = "__all__";

type Option = { value: string; label: string };

function FilterSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string | undefined;
  options: Option[];
  onChange: (value: string | undefined) => void;
}) {
  const { t } = useTranslation();
  const current = value ?? ALL;
  const allOptions = [
    { value: ALL, label: t("inspections:list.all") },
    ...options,
  ];
  return (
    <div className="flex min-w-36 flex-1 flex-col gap-1">
      <span className="text-muted-foreground text-xs">{label}</span>
      <Select
        value={current}
        onValueChange={(next) =>
          onChange(!next || next === ALL ? undefined : next)
        }
      >
        <SelectTrigger className="min-h-11 sm:min-h-9" aria-label={label}>
          <SelectValue>
            {allOptions.find((option) => option.value === current)?.label}
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          {allOptions.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function DateFilter({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string | undefined;
  onChange: (value: string | undefined) => void;
}) {
  const id = useId();
  return (
    <div className="flex min-w-36 flex-1 flex-col gap-1">
      <label htmlFor={id} className="text-muted-foreground text-xs">
        {label}
      </label>
      <Input
        id={id}
        type="date"
        className="min-h-11 sm:min-h-9"
        value={value ?? ""}
        onChange={(event) => onChange(event.target.value || undefined)}
      />
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border bg-card px-4 py-3">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="font-semibold text-xl tabular-nums">{value}</dd>
    </div>
  );
}

function InspectionList({ workspaceId, projectId }: ScreenProps) {
  const { t } = useTranslation();
  const [filters, setFilters] = useState<InspectionRunFilters>({});
  const [exporting, setExporting] = useState(false);
  // No CSV downloads on a shared device: the file would stay on it.
  const onDevice = useSharedDeviceMode();
  const { data: checklists } = useInspectionChecklists(projectId, {
    includeArchived: true,
  });
  const { data: users } = useGetActiveWorkspaceUsers(workspaceId);
  const runs = useProjectInspections(projectId, filters);
  const set = (patch: Partial<InspectionRunFilters>) =>
    setFilters((current) => ({ ...current, ...patch }));

  const people = useMemo<Option[]>(
    () =>
      (users?.members ?? []).map((member) => ({
        value: member.userId,
        label: member.user?.name ?? member.user?.email ?? "",
      })),
    [users],
  );

  const exportCsv = async () => {
    setExporting(true);
    try {
      const { blob, fileName } = await exportProjectInspections(
        projectId,
        filters,
      );
      saveFile(blob, fileName);
    } catch (error) {
      toast.error(inspectionError(error, t("inspections:list.exportError")));
    } finally {
      setExporting(false);
    }
  };

  const summary = runs.data?.pages[0]?.summary;
  const items = runs.data?.pages.flatMap((page) => page.runs) ?? [];
  const hasFilters = Object.values(filters).some(Boolean);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-2">
        <DateFilter
          label={t("inspections:list.from")}
          value={filters.from}
          onChange={(from) => set({ from })}
        />
        <DateFilter
          label={t("inspections:list.to")}
          value={filters.to}
          onChange={(to) => set({ to })}
        />
        <FilterSelect
          label={t("inspections:list.checklist")}
          value={filters.checklistId}
          options={(checklists ?? []).map((checklist) => ({
            value: checklist.id,
            label: checklist.name,
          }))}
          onChange={(checklistId) => set({ checklistId })}
        />
        <FilterSelect
          label={t("inspections:list.outcome")}
          value={filters.outcome}
          options={[
            { value: "pass", label: t("inspections:outcome.pass") },
            { value: "fail", label: t("inspections:outcome.fail") },
          ]}
          onChange={(outcome) =>
            set({ outcome: outcome as InspectionRunFilters["outcome"] })
          }
        />
        <FilterSelect
          label={t("inspections:list.status")}
          value={filters.status}
          options={[
            { value: "pending", label: t("inspections:status.pending") },
            { value: "in_progress", label: t("inspections:status.inProgress") },
            { value: "completed", label: t("inspections:status.completed") },
          ]}
          onChange={(status) =>
            set({ status: status as InspectionRunFilters["status"] })
          }
        />
        <FilterSelect
          label={t("inspections:list.performer")}
          value={filters.performerId}
          options={people}
          onChange={(performerId) => set({ performerId })}
        />
        <div className="flex gap-2">
          {hasFilters && (
            <Button
              variant="ghost"
              className="min-h-11 sm:min-h-9"
              onClick={() => setFilters({})}
            >
              {t("inspections:list.clearFilters")}
            </Button>
          )}
          {onDevice ? null : (
            <Button
              variant="outline"
              className="min-h-11 gap-1.5 sm:min-h-9"
              loading={exporting}
              onClick={exportCsv}
            >
              <Download aria-hidden className="size-4" />
              {t("inspections:list.exportCsv")}
            </Button>
          )}
        </div>
      </div>

      {summary && (
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat
            label={t("inspections:list.total")}
            value={formatNumber(summary.total)}
          />
          <Stat
            label={t("inspections:list.completed")}
            value={formatNumber(summary.completed)}
          />
          <Stat
            label={t("inspections:list.failed")}
            value={formatNumber(summary.failed)}
          />
          <Stat
            label={t("inspections:list.failRate")}
            value={
              summary.failRate === null
                ? "-"
                : formatNumber(summary.failRate, {
                    style: "percent",
                    maximumFractionDigits: 0,
                  })
            }
          />
        </dl>
      )}

      {runs.isPending ? (
        <div className="space-y-2">
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
        </div>
      ) : runs.isError ? (
        <p className="text-muted-foreground text-sm">
          {t("inspections:list.loadError")}
        </p>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-dashed px-4 py-10 text-center">
          <ClipboardCheck
            aria-hidden
            className="mx-auto mb-2 size-6 text-muted-foreground"
          />
          <p className="font-medium text-sm">
            {hasFilters
              ? t("inspections:list.emptyFiltered")
              : t("inspections:list.emptyTitle")}
          </p>
          {!hasFilters && (
            <p className="mt-1 text-muted-foreground text-sm">
              {t("inspections:list.emptyDescription")}
            </p>
          )}
        </div>
      ) : (
        <ul className="divide-y rounded-xl border">
          {items.map((run) => {
            const when = run.completedAt ?? run.startedAt ?? run.createdAt;
            return (
              <li key={run.id}>
                <Link
                  to="/dashboard/workspace/$workspaceId/project/$projectId/inspections/$runId"
                  params={{ workspaceId, projectId, runId: run.id }}
                  className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
                >
                  {/* On a phone the result badge wraps under the text,
                      which keeps the row's full width. */}
                  <div className="min-w-64 flex-1">
                    <p className="truncate font-medium text-sm">
                      {run.checklistName}
                      <span className="font-normal text-muted-foreground">
                        {" · "}
                        {run.task.key} {run.task.title}
                      </span>
                    </p>
                    <p className="truncate text-muted-foreground text-xs">
                      {formatDateTime(when)}
                      {run.performer ? ` · ${run.performer.name}` : ""}
                      {run.asset
                        ? ` · ${run.asset.code} ${run.asset.name}`
                        : ""}
                      {run.location ? ` · ${run.location}` : ""}
                      {run.amendedAt
                        ? ` · ${t("inspections:list.amended")}`
                        : ""}
                    </p>
                  </div>
                  <InspectionResultBadge run={run} />
                </Link>
              </li>
            );
          })}
        </ul>
      )}

      {runs.hasNextPage && (
        <div className="flex justify-center">
          <Button
            variant="outline"
            className="min-h-11"
            loading={runs.isFetchingNextPage}
            onClick={() => runs.fetchNextPage()}
          >
            {t("inspections:list.loadMore")}
          </Button>
        </div>
      )}
    </div>
  );
}

/**
 * The project's Inspections section: every checklist run, newest first,
 * with filters, totals (fail rate) and a CSV export of what is filtered.
 */
export default function InspectionsScreen({
  workspaceId,
  projectId,
}: ScreenProps) {
  const { t } = useTranslation();
  const { data: project } = useGetProject({ id: projectId, workspaceId });
  const { isEnabled } = useProjectFeatures({ projectId, workspaceId });
  const { canUpdateProjects, isCheckingPermissions } = useWorkspacePermission();
  const canManage =
    !isCheckingPermissions && canUpdateProjects() && isEnabled("inspections");

  return (
    <ProjectLayout
      projectId={projectId}
      workspaceId={workspaceId}
      activeSection="inspections"
      headerActions={
        canManage ? (
          <Button
            size="xs"
            variant="outline"
            className="gap-1"
            data-tip="inspections.manage"
            render={
              <Link
                to="/dashboard/settings/projects/$projectId/inspections"
                params={{ projectId }}
              />
            }
          >
            <Settings className="size-3" />
            <TopBarLabel>{t("inspections:list.manageChecklists")}</TopBarLabel>
          </Button>
        ) : null
      }
    >
      <PageTitle
        title={t("inspections:list.documentTitle", {
          project: project?.name ?? "",
        })}
        hideAppName
      />
      <ProjectFeatureGate
        projectId={projectId}
        workspaceId={workspaceId}
        feature="inspections"
      >
        <div className="mx-auto w-full max-w-5xl p-4">
          <InspectionList workspaceId={workspaceId} projectId={projectId} />
        </div>
      </ProjectFeatureGate>
    </ProjectLayout>
  );
}

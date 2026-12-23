import { Link, useNavigate } from "@tanstack/react-router";
import { FolderKanban, PauseCircle } from "lucide-react";
import { useTranslation } from "react-i18next";
import { ProjectTile } from "@/components/context-panel/panel-primitives";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useCostingProjects } from "@/hooks/queries/costing/use-costing";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import { BudgetMeter } from "./budget-meter";
import {
  CostingEmpty,
  CostingLoadError,
  CostingRowsSkeleton,
} from "./costing-states";
import { useMoney } from "./use-money";

// The project column stays put while the figures scroll sideways on
// narrow screens, as in the analytics tables.
const STICKY = "sticky left-0 z-[1] bg-background";

/** Every project I may see, with its budget against actual cost. */
export function CostingProjectsTab({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const list = useCostingProjects(workspaceId);
  const { money } = useMoney(list.data?.currency);
  // Budgets need budget:read; the API leaves them out otherwise.
  const seesBudget = useWorkspacePermission().canReadBudgets();

  if (list.isPending) return <CostingRowsSkeleton />;
  if (list.isError) return <CostingLoadError onRetry={() => list.refetch()} />;
  const projects = list.data.projects;
  if (projects.length === 0) {
    return (
      <CostingEmpty
        icon={<FolderKanban aria-hidden />}
        title={t("costing:projects.emptyTitle")}
        description={t("costing:projects.emptyDescription")}
      />
    );
  }

  const open = (projectId: string) =>
    void navigate({
      to: "/dashboard/workspace/$workspaceId/costing/project/$projectId",
      params: { workspaceId, projectId },
    });

  return (
    <Table>
      <caption className="sr-only">{t("costing:projects.caption")}</caption>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead className={cn(STICKY, "h-9 ps-3 text-xs sm:ps-4")}>
            {t("costing:projects.project")}
          </TableHead>
          {seesBudget && (
            <TableHead className="h-9 text-right text-xs">
              {t("costing:projects.budget")}
            </TableHead>
          )}
          <TableHead className="h-9 text-right text-xs">
            {t("costing:projects.actual")}
          </TableHead>
          <TableHead className="h-9 text-right text-xs">
            {t("costing:projects.committed")}
          </TableHead>
          {seesBudget && (
            <TableHead className="h-9 text-xs">
              {t("costing:projects.used")}
            </TableHead>
          )}
          <TableHead className="h-9 pe-3 text-right text-xs sm:pe-4">
            {t("costing:projects.billable")}
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {projects.map((project) => (
          <TableRow
            key={project.projectId}
            className="group cursor-pointer"
            onClick={(event) => {
              // The link handles its own clicks (and modifier keys).
              if ((event.target as HTMLElement).closest("a")) return;
              open(project.projectId);
            }}
          >
            <TableHead
              scope="row"
              className={cn(
                STICKY,
                "h-11 max-w-[55vw] ps-3 font-normal text-foreground group-hover:bg-[color-mix(in_srgb,var(--muted)_72%,var(--background))] sm:max-w-80 sm:ps-4",
              )}
            >
              <span className="flex min-w-0 items-center gap-2">
                <ProjectTile
                  icon={project.icon}
                  seed={project.projectId}
                  className="size-5 shrink-0"
                />
                <Link
                  to="/dashboard/workspace/$workspaceId/costing/project/$projectId"
                  params={{ workspaceId, projectId: project.projectId }}
                  className="min-w-0 truncate rounded-sm py-1 font-medium text-[13px] outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {project.name}
                </Link>
                {project.heldAt && (
                  <Badge variant="warning" size="sm" className="shrink-0">
                    <PauseCircle aria-hidden />
                    <span className="max-sm:sr-only">
                      {t("costing:hold.badge")}
                    </span>
                  </Badge>
                )}
              </span>
            </TableHead>
            {seesBudget && (
              <TableCell className="text-right text-[13px] tabular-nums">
                {project.budgetMinor === null ? (
                  <span className="text-muted-foreground">—</span>
                ) : (
                  money(project.budgetMinor)
                )}
              </TableCell>
            )}
            <TableCell className="text-right text-[13px] tabular-nums">
              {money(project.actualMinor)}
            </TableCell>
            <TableCell className="text-right text-[13px] tabular-nums">
              {project.committedMinor === 0 ? (
                <span className="text-muted-foreground">—</span>
              ) : (
                money(project.committedMinor)
              )}
            </TableCell>
            {seesBudget && (
              <TableCell className="min-w-40">
                <BudgetMeter
                  actualMinor={project.actualMinor}
                  budgetMinor={project.budgetMinor}
                />
              </TableCell>
            )}
            <TableCell className="pe-3 text-right text-[13px] text-muted-foreground tabular-nums sm:pe-4">
              {money(project.billableMinor)}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

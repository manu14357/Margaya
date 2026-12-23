import { History } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  EmptyState,
  ListRows,
  LoadError,
  RowsSkeleton,
} from "@/components/maintenance/maintenance-common";
import { Badge } from "@/components/ui/badge";
import type { PlanningRun } from "@/fetchers/planning/planning";
import { usePlanningRuns } from "@/hooks/queries/planning/use-planning";
import type { ModuleTabProps } from "@/lib/module-search";
import { RunPlanningAction, useAgo } from "./planning-ui";

/** The last runs: when, by whom, and what they suggested. */
export function RunsTab({ workspaceId }: ModuleTabProps) {
  const { t } = useTranslation();
  const runs = usePlanningRuns(workspaceId);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <RunPlanningAction workspaceId={workspaceId} />
      {runs.isPending ? (
        <RowsSkeleton />
      ) : runs.isError ? (
        <LoadError onRetry={() => void runs.refetch()} />
      ) : runs.data.runs.length === 0 ? (
        <EmptyState
          icon={<History aria-hidden />}
          title={t("planning:runs.emptyTitle")}
          description={t("planning:runs.emptyDescription")}
        />
      ) : (
        <ListRows label={t("planning:tabs.runs")}>
          {runs.data.runs.map((run) => (
            <RunRow key={run.id} run={run} />
          ))}
        </ListRows>
      )}
    </div>
  );
}

function RunRow({ run }: { run: PlanningRun }) {
  const { t, i18n } = useTranslation();
  const ago = useAgo();
  const status = {
    running: {
      label: t("planning:runs.statusRunning"),
      variant: "info" as const,
    },
    done: { label: t("planning:runs.statusDone"), variant: "success" as const },
    failed: {
      label: t("planning:runs.statusFailed"),
      variant: "error" as const,
    },
    superseded: {
      label: t("planning:runs.statusSuperseded"),
      variant: "secondary" as const,
    },
  }[run.status];
  const started = new Date(run.startedAt);
  const seconds =
    run.finishedAt === null
      ? null
      : Math.max(
          1,
          Math.ceil(
            (new Date(run.finishedAt).getTime() - started.getTime()) / 1000,
          ),
        );
  return (
    <li className="flex min-w-0 flex-col gap-1 px-3 py-2 sm:flex-row sm:items-center sm:gap-3 sm:px-4">
      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
        <Badge variant={status.variant}>{status.label}</Badge>
        <span
          className="text-[13px]"
          title={started.toLocaleString(i18n.language)}
        >
          {ago(run.startedAt)}
        </span>
        <span className="text-muted-foreground text-xs">
          {run.trigger === "nightly"
            ? t("planning:runs.nightly")
            : run.startedBy
              ? t("planning:runs.by", { name: run.startedBy.name })
              : ""}
        </span>
      </span>
      <span className="flex flex-wrap items-center gap-x-3 text-muted-foreground text-xs sm:justify-end">
        {run.status === "done" && (
          <>
            <span>{t("planning:runs.items", { count: run.items })}</span>
            <span>
              {t("planning:runs.orders", { count: run.plannedOrders })}
            </span>
            <span>{t("planning:runs.actions", { count: run.actions })}</span>
          </>
        )}
        {run.status === "failed" && run.error && (
          <span className="text-destructive-foreground">{run.error}</span>
        )}
        {seconds !== null && (
          <span>{t("planning:runs.took", { count: seconds })}</span>
        )}
      </span>
    </li>
  );
}

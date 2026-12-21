import { Link } from "@tanstack/react-router";
import { Coins, Pencil, ScrollText } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import WorkspaceLayout from "@/components/common/workspace-layout";
import PageTitle from "@/components/page-title";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { AppGate } from "@/components/workspace-apps/app-gate";
import type { ProjectCostSummary } from "@/fetchers/costing/costing";
import { usePriceProjectTime } from "@/hooks/mutations/costing/use-costing-mutations";
import {
  useProjectCostEntries,
  useProjectCosts,
} from "@/hooks/queries/costing/use-costing";
import useGetProject from "@/hooks/queries/project/use-get-project";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import { HttpError } from "@/lib/http-error";
import { toast } from "@/lib/toast";
import { BudgetDialog } from "./budget-dialog";
import { BudgetMeter } from "./budget-meter";
import {
  CostingEmpty,
  CostingLoadError,
  CostingRowsSkeleton,
} from "./costing-states";
import { useCostDate } from "./use-cost-date";
import { useMoney } from "./use-money";

const PAGE_SIZE = 50;

/** One project's costs: budget against actual, breakdowns and the ledger. */
export default function ProjectCostsPage({
  workspaceId,
  projectId,
}: {
  workspaceId: string;
  projectId: string;
}) {
  const { t } = useTranslation();
  const { data: project } = useGetProject({ id: projectId, workspaceId });
  const { canReadCosts, canUpdateBudgets, isCheckingPermissions } =
    useWorkspacePermission();
  const [editing, setEditing] = useState(false);
  // budget:update, as the API checks; budgets are workspace money.
  const canBudget =
    !isCheckingPermissions && canReadCosts() && canUpdateBudgets();
  const title = project?.name
    ? t("costing:project.title", { name: project.name })
    : t("costing:title");
  const back = (
    <TopBarBack
      label={t("costing:project.back")}
      link={
        <Link
          to="/dashboard/workspace/$workspaceId/costing"
          params={{ workspaceId }}
        />
      }
    />
  );
  return (
    <AppGate workspaceId={workspaceId} appKey="costing">
      <PageTitle title={title} />
      <WorkspaceLayout
        title={title}
        back={back}
        headerActions={
          canBudget ? (
            <Button
              variant="outline"
              size="xs"
              className="gap-1"
              aria-label={t("costing:budget.edit")}
              title={t("costing:budget.edit")}
              onClick={() => setEditing(true)}
            >
              <Pencil className="size-3" aria-hidden />
              <span className="max-sm:sr-only">{t("costing:budget.edit")}</span>
            </Button>
          ) : undefined
        }
      >
        <ProjectCosts
          workspaceId={workspaceId}
          projectId={projectId}
          editing={canBudget && editing}
          onEditingChange={setEditing}
        />
      </WorkspaceLayout>
    </AppGate>
  );
}

function ProjectCosts({
  workspaceId,
  projectId,
  editing,
  onEditingChange,
}: {
  workspaceId: string;
  projectId: string;
  editing: boolean;
  onEditingChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const { canReadCosts, isCheckingPermissions } = useWorkspacePermission();
  const summary = useProjectCosts(
    workspaceId,
    projectId,
    !isCheckingPermissions && canReadCosts(),
  );

  if (isCheckingPermissions) return <CostingRowsSkeleton />;
  if (!canReadCosts()) {
    return (
      <CostingEmpty
        icon={<Coins aria-hidden />}
        title={t("costing:noAccess.title")}
        description={t("costing:noAccess.description")}
      />
    );
  }
  if (summary.isPending) return <CostingRowsSkeleton rows={8} />;
  if (summary.isError) {
    if (
      summary.error instanceof HttpError &&
      (summary.error.status === 403 || summary.error.status === 404)
    ) {
      return (
        <CostingEmpty
          icon={<Coins aria-hidden />}
          title={t("costing:project.unavailableTitle")}
          description={t("costing:project.unavailableDescription")}
        />
      );
    }
    return <CostingLoadError onRetry={() => summary.refetch()} />;
  }
  const data = summary.data;

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 p-3 sm:p-4 lg:p-6">
      <Overview
        workspaceId={workspaceId}
        projectId={projectId}
        summary={data}
      />
      <Breakdowns summary={data} />
      <Ledger workspaceId={workspaceId} projectId={projectId} />
      <BudgetDialog
        workspaceId={workspaceId}
        projectId={projectId}
        summary={data}
        open={editing}
        onOpenChange={onEditingChange}
      />
    </div>
  );
}

function Overview({
  workspaceId,
  projectId,
  summary,
}: {
  workspaceId: string;
  projectId: string;
  summary: ProjectCostSummary;
}) {
  const { t } = useTranslation();
  const { canManageCostRates, canReadBudgets } = useWorkspacePermission();
  const seesBudget = canReadBudgets();
  const price = usePriceProjectTime(workspaceId, projectId);
  const priceTime = () =>
    price.mutate(undefined, {
      onSuccess: (next) =>
        next.unpricedSeconds < summary.unpricedSeconds
          ? toast.success(t("costing:project.priceTimeDone"))
          : toast.info(t("costing:project.priceTimeNone")),
      onError: () => toast.error(t("costing:project.priceTimeError")),
    });
  const { money, hours } = useMoney(summary.currency);
  const total = summary.budgets.find((budget) => budget.kind === "total");
  const budgetMinor = total?.amountMinor ?? null;
  const stats = [
    { label: t("costing:project.actual"), value: money(summary.totalMinor) },
    seesBudget
      ? {
          label: t("costing:project.budget"),
          value:
            budgetMinor === null
              ? t("costing:budget.none")
              : money(budgetMinor),
          muted: budgetMinor === null,
        }
      : {
          label: t("costing:projects.committed"),
          value: money(summary.purchases.committedMinor),
        },
    {
      label: t("costing:project.billable"),
      value: money(summary.billableMinor),
    },
    {
      label: t("costing:project.hours"),
      value: total?.minutes
        ? t("costing:project.hoursOfBudget", {
            hours: hours(summary.seconds),
            budget: hours(total.minutes * 60),
          })
        : t("costing:ledger.hours", { hours: hours(summary.seconds) }),
    },
  ];

  return (
    <section aria-labelledby="cost-overview" className="space-y-3">
      <h2 id="cost-overview" className="font-medium text-sm">
        {t("costing:project.overview")}
      </h2>
      <dl className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
        {stats.map((stat) => (
          <div
            key={stat.label}
            className="min-w-0 rounded-lg border border-border/80 bg-card px-3 py-2.5"
          >
            <dt className="text-muted-foreground text-xs">{stat.label}</dt>
            <dd
              className={cn(
                "truncate font-semibold text-base tabular-nums",
                stat.muted && "font-medium text-muted-foreground text-sm",
              )}
            >
              {stat.value}
            </dd>
          </div>
        ))}
      </dl>
      {summary.productionMinor > 0 && (
        <p className="text-muted-foreground text-xs">
          {t("costing:project.production", {
            amount: money(summary.productionMinor),
          })}
        </p>
      )}
      {summary.purchases.committedMinor > 0 && (
        <p className="text-muted-foreground text-xs">
          {t("costing:projects.purchases", {
            committed: money(summary.purchases.committedMinor),
            received: money(summary.purchases.receivedMinor),
          })}
        </p>
      )}
      {summary.purchases.unconverted > 0 && (
        <p className="text-muted-foreground text-xs">
          {t("costing:projects.purchasesUnconverted", {
            count: summary.purchases.unconverted,
          })}
        </p>
      )}
      {seesBudget && (
        <BudgetMeter
          actualMinor={summary.totalMinor}
          budgetMinor={budgetMinor}
        />
      )}
      {summary.unpricedSeconds > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <p className="min-w-0 text-muted-foreground text-xs">
            {t("costing:project.unpriced", {
              hours: hours(summary.unpricedSeconds),
            })}
          </p>
          {canManageCostRates() && (
            <Button
              variant="outline"
              size="xs"
              loading={price.isPending}
              onClick={priceTime}
            >
              {t("costing:project.priceTime")}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}

type BreakdownRow = { key: string; label: ReactNode; cells: ReactNode[] };

function BreakdownTable({
  id,
  title,
  headers,
  rows,
}: {
  id: string;
  title: string;
  headers: string[];
  rows: BreakdownRow[];
}) {
  const { t } = useTranslation();
  return (
    <section aria-labelledby={id} className="min-w-0 space-y-2">
      <h2 id={id} className="font-medium text-sm">
        {title}
      </h2>
      {rows.length === 0 ? (
        <p className="text-muted-foreground text-xs">
          {t("costing:project.nothingYet")}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border/80 bg-card">
          <table className="w-full text-[13px]">
            <thead>
              <tr className="border-border/60 border-b text-muted-foreground text-xs">
                {headers.map((header, index) => (
                  <th
                    key={header}
                    scope="col"
                    className={cn(
                      "whitespace-nowrap px-3 py-1.5 font-medium",
                      index === 0 ? "w-full text-left" : "text-right",
                    )}
                  >
                    {header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr
                  key={row.key}
                  className="border-border/40 border-b last:border-0"
                >
                  <th
                    scope="row"
                    className="px-3 py-2 text-left align-top font-normal"
                  >
                    <span className="line-clamp-2 break-words">
                      {row.label}
                    </span>
                  </th>
                  {row.cells.map((cell, index) => (
                    <td
                      // biome-ignore lint/suspicious/noArrayIndexKey: fixed columns
                      key={index}
                      className="whitespace-nowrap px-3 py-2 text-right align-top tabular-nums"
                    >
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Breakdowns({ summary }: { summary: ProjectCostSummary }) {
  const { t, i18n } = useTranslation();
  // The API answers "2026-12"; show it as the month's name.
  const monthFormat = new Intl.DateTimeFormat(i18n.resolvedLanguage, {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
  const monthLabel = (month: string) => {
    const date = new Date(`${month}-01T00:00:00Z`);
    return Number.isNaN(date.getTime()) ? month : monthFormat.format(date);
  };
  const { money, hours } = useMoney(summary.currency);
  const kindLabel = {
    labour: t("costing:kinds.labour"),
    expense: t("costing:kinds.expense"),
    material: t("costing:kinds.material"),
  } as const;
  const budgetFor = (kind: string) =>
    summary.budgets.find((budget) => budget.kind === kind)?.amountMinor ?? null;
  const none = <span className="text-muted-foreground">—</span>;

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <BreakdownTable
        id="cost-by-kind"
        title={t("costing:project.byKind")}
        headers={[
          t("costing:project.kind"),
          t("costing:project.budget"),
          t("costing:project.actual"),
        ]}
        rows={summary.byKind.map((row) => {
          const budget = budgetFor(row.kind);
          return {
            key: row.kind,
            label: kindLabel[row.kind],
            cells: [
              budget === null ? none : money(budget),
              money(row.amountMinor),
            ],
          };
        })}
      />
      <BreakdownTable
        id="cost-by-person"
        title={t("costing:project.byPerson")}
        headers={[
          t("costing:project.person"),
          t("costing:project.hours"),
          t("costing:project.actual"),
        ]}
        rows={summary.byPerson.map((row) => ({
          key: row.userId ?? "none",
          label: row.name ?? t("costing:formerMember"),
          // Null: withheld without cost_rate:read.
          cells: [
            row.seconds === null ? none : hours(row.seconds),
            money(row.amountMinor),
          ],
        }))}
      />
      <BreakdownTable
        id="cost-by-month"
        title={t("costing:project.byMonth")}
        headers={[
          t("costing:project.month"),
          t("costing:project.hours"),
          t("costing:project.actual"),
        ]}
        rows={summary.byMonth.map((row) => ({
          key: row.month,
          label: monthLabel(row.month),
          cells: [hours(row.seconds), money(row.amountMinor)],
        }))}
      />
      <BreakdownTable
        id="cost-by-task"
        title={t("costing:project.byTask")}
        headers={[
          t("costing:project.task"),
          t("costing:project.hours"),
          t("costing:project.actual"),
        ]}
        rows={summary.byTask.map((row) => ({
          key: row.taskId ?? "none",
          label: (
            <TaskLabel
              taskId={row.taskId}
              taskKey={row.key}
              title={row.title}
            />
          ),
          cells: [
            row.seconds === null ? none : hours(row.seconds),
            money(row.amountMinor),
          ],
        }))}
      />
    </div>
  );
}

/**
 * "MFG-7 Fit the press". A task since moved to a project the reader can't
 * see comes without its key and title (the API blanks both).
 */
function TaskLabel({
  taskId,
  taskKey,
  title,
}: {
  taskId: string | null;
  taskKey: string | null;
  title: string | null;
}) {
  const { t } = useTranslation();
  if (!taskId) {
    return (
      <span className="text-muted-foreground">
        {t("costing:project.noTask")}
      </span>
    );
  }
  if (!title) {
    return (
      <span className="text-muted-foreground">
        {t("costing:project.hiddenTask")}
      </span>
    );
  }
  return (
    <>
      {taskKey && (
        <span className="me-1.5 font-mono text-[11px] text-muted-foreground">
          {taskKey}
        </span>
      )}
      {title}
    </>
  );
}

function Ledger({
  workspaceId,
  projectId,
}: {
  workspaceId: string;
  projectId: string;
}) {
  const { t } = useTranslation();
  const { day } = useCostDate();
  const [offset, setOffset] = useState(0);
  const entries = useProjectCostEntries(workspaceId, projectId, {
    limit: PAGE_SIZE,
    offset,
  });
  const { money, hours } = useMoney(entries.data?.currency);
  const kindLabel = {
    labour: t("costing:kinds.labour"),
    expense: t("costing:kinds.expense"),
    material: t("costing:kinds.material"),
  } as const;

  let body: ReactNode;
  if (entries.isPending) {
    body = <CostingRowsSkeleton />;
  } else if (entries.isError) {
    body = <CostingLoadError onRetry={() => entries.refetch()} />;
  } else if (entries.data.entries.length === 0) {
    body = (
      <CostingEmpty
        icon={<ScrollText aria-hidden />}
        title={t("costing:ledger.emptyTitle")}
        description={t("costing:ledger.emptyDescription")}
      />
    );
  } else {
    const total = entries.data.total;
    body = (
      <>
        <ul
          aria-label={t("costing:ledger.title")}
          className="rounded-lg border border-border/80 bg-card"
        >
          {entries.data.entries.map((entry) => (
            <li
              key={entry.id}
              className="space-y-1 border-border/40 border-b px-3 py-2 last:border-0"
            >
              <div className="flex items-start gap-3">
                <span className="line-clamp-2 min-w-0 flex-1 break-words text-[13px]">
                  {entry.description ??
                    entry.taskTitle ??
                    kindLabel[entry.kind]}
                </span>
                <span
                  className={cn(
                    "shrink-0 text-right text-[13px] tabular-nums",
                    (entry.amountMinor < 0 || entry.noRate) &&
                      "text-muted-foreground",
                  )}
                >
                  {entry.noRate
                    ? t("costing:ledger.noRate")
                    : money(entry.amountMinor)}
                </span>
              </div>
              <p className="line-clamp-2 text-muted-foreground text-xs sm:line-clamp-1">
                {entry.reversesId && (
                  <Badge
                    variant="outline"
                    size="sm"
                    className="me-1.5 align-middle"
                  >
                    {t("costing:ledger.reversal")}
                  </Badge>
                )}
                {entry.reversedBy && (
                  <Badge
                    variant="secondary"
                    size="sm"
                    className="me-1.5 align-middle"
                  >
                    {t("costing:ledger.reversed")}
                  </Badge>
                )}
                {[
                  day(entry.entryDate),
                  kindLabel[entry.kind],
                  entry.taskKey,
                  entry.userName,
                  entry.seconds
                    ? t("costing:ledger.hours", {
                        hours: hours(Math.abs(entry.seconds)),
                      })
                    : null,
                  entry.billable ? t("costing:billable.label") : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </li>
          ))}
        </ul>
        {total > PAGE_SIZE && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 text-muted-foreground text-xs">
            <span className="tabular-nums">
              {t("costing:ledger.page", {
                from: offset + 1,
                to: Math.min(offset + PAGE_SIZE, total),
                total,
              })}
            </span>
            <div className="flex gap-1.5">
              <Button
                size="xs"
                variant="outline"
                disabled={offset === 0}
                onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
              >
                {t("costing:ledger.previous")}
              </Button>
              <Button
                size="xs"
                variant="outline"
                disabled={offset + PAGE_SIZE >= total}
                onClick={() => setOffset(offset + PAGE_SIZE)}
              >
                {t("costing:ledger.next")}
              </Button>
            </div>
          </div>
        )}
      </>
    );
  }

  return (
    <section aria-labelledby="cost-ledger" className="space-y-2">
      <div className="space-y-0.5">
        <h2 id="cost-ledger" className="font-medium text-sm">
          {t("costing:ledger.title")}
        </h2>
        <p className="text-muted-foreground text-xs">
          {t("costing:ledger.hint")}
        </p>
      </div>
      {body}
    </section>
  );
}

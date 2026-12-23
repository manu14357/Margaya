import { Link } from "@tanstack/react-router";
import { CalendarClock, Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { MaintenancePlan } from "@/fetchers/maintenance/maintenance";
import { usePlans } from "@/hooks/queries/maintenance/use-maintenance";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDay, weekdayName } from "@/lib/maintenance/datetime";
import {
  EmptyState,
  ListRowLink,
  ListRows,
  ListToolbar,
  LoadError,
  MetaLine,
  OptionSelect,
  RowsSkeleton,
  ToolbarSearch,
  useMaintenanceLabels,
} from "./maintenance-common";
import { WorkCenterOptions } from "./maintenance-pickers";
import { PlanFormDialog } from "./plan-form-dialog";

type ActiveFilter = "true" | "false" | "all";

/** "Monthly", "Every 2 weeks (Mon, Thu)", ... */
export function usePlanRhythm() {
  const { t, i18n } = useTranslation();
  const labels = useMaintenanceLabels();
  const every = (plan: Pick<MaintenancePlan, "frequency" | "interval">) => {
    const count = plan.interval;
    if (count === 1) return labels.frequency[plan.frequency];
    switch (plan.frequency) {
      case "daily":
        return t("maintenance:plans.everyDays", { count });
      case "weekly":
        return t("maintenance:plans.everyWeeks", { count });
      case "monthly":
        return t("maintenance:plans.everyMonths", { count });
      case "quarterly":
        return t("maintenance:plans.everyQuarters", { count });
      default:
        return t("maintenance:plans.everyYears", { count });
    }
  };
  return (
    plan: Pick<MaintenancePlan, "frequency" | "interval" | "weekdays">,
  ) => {
    if (plan.frequency !== "weekly" || plan.weekdays.length === 0)
      return every(plan);
    const days = [...plan.weekdays]
      .sort((a, b) => a - b)
      .map((day) => weekdayName(day, i18n.language));
    return `${every(plan)} (${days.join(", ")})`;
  };
}

/** Preventive plans and when each next creates an order. */
export function PlansTab({
  workspaceId,
  adding,
  onAddingChange,
}: {
  workspaceId: string;
  /** The "Add plan" dialog; the page's top bar opens it. */
  adding: boolean;
  onAddingChange: (open: boolean) => void;
}) {
  const { t, i18n } = useTranslation();
  const rhythm = usePlanRhythm();
  const { canUpdateMaintenance, canReadWorkCenters } = useWorkspacePermission();
  const [active, setActive] = useState<ActiveFilter>("all");
  const [workCenterId, setWorkCenterId] = useState<string | null>(null);
  const [text, setText] = useState("");
  const plans = usePlans(workspaceId, {
    active,
    ...(workCenterId ? { workCenterId } : {}),
  });
  // The whole list is loaded, so searching it needs no request.
  const needle = text.trim().toLocaleLowerCase();
  const items = (plans.data?.items ?? []).filter((plan) =>
    [
      plan.name,
      plan.workCenter?.name,
      plan.asset?.code,
      plan.asset?.name,
      plan.assigneeName,
    ].some((value) => value?.toLocaleLowerCase().includes(needle)),
  );
  const filtered = active !== "all" || workCenterId !== null || needle !== "";
  const clear = () => {
    setActive("all");
    setWorkCenterId(null);
    setText("");
  };

  let content: React.ReactNode;
  if (plans.isPending) {
    content = <RowsSkeleton />;
  } else if (plans.isError) {
    content = <LoadError onRetry={() => void plans.refetch()} />;
  } else if (items.length === 0 && filtered) {
    content = (
      <EmptyState
        title={t("maintenance:plans.noMatchTitle")}
        description={t("maintenance:orders.noMatchDescription")}
        action={
          <Button variant="ghost" size="sm" onClick={clear}>
            {t("maintenance:common.clearFilters")}
          </Button>
        }
      />
    );
  } else if (items.length === 0) {
    content = (
      <EmptyState
        icon={<CalendarClock aria-hidden />}
        title={t("maintenance:plans.emptyTitle")}
        description={t("maintenance:plans.emptyDescription")}
        action={
          canUpdateMaintenance() ? (
            <Button size="sm" onClick={() => onAddingChange(true)}>
              <Plus aria-hidden />
              {t("maintenance:plans.add")}
            </Button>
          ) : undefined
        }
      />
    );
  } else {
    content = (
      <ListRows label={t("maintenance:tabs.plans")}>
        {items.map((plan) => (
          <li key={plan.id}>
            <ListRowLink
              link={
                <Link
                  to="/dashboard/workspace/$workspaceId/maintenance/plans/$planId"
                  params={{ workspaceId, planId: plan.id }}
                />
              }
              title={plan.name}
              muted={!plan.active}
              meta={
                <>
                  {!plan.active ? (
                    <Badge variant="secondary">
                      {t("maintenance:plans.paused")}
                    </Badge>
                  ) : !plan.project ? (
                    <Badge variant="warning">
                      {t("maintenance:plans.noProject")}
                    </Badge>
                  ) : null}
                  <MetaLine
                    parts={[
                      rhythm(plan),
                      plan.workCenter?.name ?? plan.asset?.name ?? null,
                      plan.assigneeName,
                      plan.active && plan.project && plan.nextDueDate
                        ? t("maintenance:plans.nextDue", {
                            date: formatDay(plan.nextDueDate, i18n.language),
                          })
                        : null,
                    ]}
                  />
                </>
              }
            />
          </li>
        ))}
      </ListRows>
    );
  }

  return (
    <div className="flex min-h-full flex-col">
      <ListToolbar>
        <ToolbarSearch
          value={text}
          onChange={setText}
          label={t("maintenance:plans.search")}
        />
        <OptionSelect
          size="sm"
          label={t("maintenance:plans.activeFilter")}
          value={active}
          onChange={(value) =>
            setActive((value as ActiveFilter | null) ?? "all")
          }
          options={[
            { value: "all", label: t("maintenance:plans.filterAllPlans") },
            { value: "true", label: t("maintenance:plans.filterActive") },
            { value: "false", label: t("maintenance:plans.filterPaused") },
          ]}
        />
        {canReadWorkCenters() && (
          <WorkCenterOptions
            size="sm"
            workspaceId={workspaceId}
            label={t("maintenance:orderForm.workCenter")}
            noneLabel={t("maintenance:kpis.allWorkCenters")}
            value={workCenterId}
            onChange={setWorkCenterId}
          />
        )}
      </ListToolbar>
      {content}
      <PlanFormDialog
        workspaceId={workspaceId}
        open={adding}
        onOpenChange={onAddingChange}
      />
    </div>
  );
}

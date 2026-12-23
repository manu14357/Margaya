import { Link } from "@tanstack/react-router";
import {
  CalendarSync,
  MoreHorizontal,
  Pencil,
  Play,
  Plus,
  Power,
  SearchX,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { PageActions } from "@/components/common/page-actions";
import { useSearchText } from "@/components/inventory/list-parts";
import {
  ConfirmDelete,
  EmptyState,
  errorText,
  HeaderAction,
  ListRowStatic,
  ListRows,
  ListToolbar,
  LoadError,
  MetaLine,
  RowsSkeleton,
  ToolbarSearch,
} from "@/components/maintenance/maintenance-common";
import { ListPager, useDay } from "@/components/purchasing/quote-ui";
import { TEXT_LINK } from "@/components/purchasing/supplier-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "@/components/ui/menu";
import type { ServicePlan } from "@/fetchers/service/plans";
import { usePlanMutations } from "@/hooks/mutations/service/use-contract-mutations";
import { usePlans } from "@/hooks/queries/service/use-contracts";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import type { ModuleTabProps } from "@/lib/module-search";
import { toast } from "@/lib/toast";
import { PlanFormDialog } from "./plan-form-dialog";
import { jobLink } from "./unit-ui";

const PAGE = 50;

/** "Every 6 months or 500 hours". */
export function usePlanEvery() {
  const { t } = useTranslation();
  return (plan: Pick<ServicePlan, "everyMonths" | "everyHours">) => {
    const months = plan.everyMonths
      ? t("service:plans.every.months", { count: plan.everyMonths })
      : null;
    const hours = plan.everyHours
      ? t("service:plans.every.hours", { count: plan.everyHours })
      : null;
    if (months && hours) {
      return t("service:plans.every.either", { months, hours });
    }
    if (months) return months;
    return plan.everyHours
      ? t("service:plans.every.onlyHours", { count: plan.everyHours })
      : "";
  };
}

/** Service → Plans: planned service on customer units, made into jobs when due. */
export function PlansTab({
  workspaceId,
  search,
  onSearchChange,
}: ModuleTabProps) {
  const { t } = useTranslation();
  const { canUpdateServiceUnits } = useWorkspacePermission();
  const canEdit = canUpdateServiceUnits();
  const page = Math.max(1, Math.floor(Number(search.page)) || 1);
  const plans = usePlans(workspaceId, {
    ...(search.q ? { q: search.q } : {}),
    limit: String(PAGE),
    offset: String((page - 1) * PAGE),
  });
  const change = (q: string) => onSearchChange({ q, page: "" });
  const [text, setText] = useSearchText(search.q, change);
  const [creating, setCreating] = useState(false);
  const rows = plans.data?.plans ?? [];

  return (
    <>
      <PageActions>
        {canEdit && (
          <HeaderAction
            icon={Plus}
            label={t("service:plans.actions.create")}
            onClick={() => setCreating(true)}
          />
        )}
      </PageActions>
      <ListToolbar>
        <ToolbarSearch
          value={text}
          onChange={setText}
          label={t("service:plans.list.search")}
        />
      </ListToolbar>

      {plans.isPending ? (
        <RowsSkeleton />
      ) : plans.isError && rows.length === 0 ? (
        <LoadError onRetry={() => void plans.refetch()} />
      ) : rows.length === 0 ? (
        search.q ? (
          <EmptyState
            icon={<SearchX aria-hidden />}
            title={t("service:plans.list.noMatchTitle")}
            description={t("service:plans.list.noMatchDescription")}
            action={
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setText("");
                  change("");
                }}
              >
                {t("service:plans.list.clear")}
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon={<CalendarSync aria-hidden />}
            title={t("service:plans.list.emptyTitle")}
            description={t("service:plans.list.emptyDescription")}
            action={
              canEdit ? (
                <Button size="sm" onClick={() => setCreating(true)}>
                  <Plus aria-hidden />
                  {t("service:plans.actions.create")}
                </Button>
              ) : undefined
            }
          />
        )
      ) : (
        <>
          <PlanRows workspaceId={workspaceId} plans={rows} showUnit />
          <ListPager
            page={page}
            total={plans.data?.total ?? 0}
            pageSize={PAGE}
            onPage={(next) =>
              onSearchChange({ page: next === 1 ? "" : String(next) })
            }
          />
        </>
      )}

      {canEdit && (
        <PlanFormDialog
          workspaceId={workspaceId}
          open={creating}
          onOpenChange={setCreating}
        />
      )}
    </>
  );
}

/** Plan rows with their actions; the unit page lists its own the same way. */
export function PlanRows({
  workspaceId,
  plans,
  showUnit,
}: {
  workspaceId: string;
  plans: readonly ServicePlan[];
  showUnit?: boolean;
}) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState<ServicePlan | null>(null);
  const [deleting, setDeleting] = useState<ServicePlan | null>(null);
  const mutations = usePlanMutations(workspaceId);
  return (
    <>
      <ListRows label={t("service:tabs.plans")}>
        {plans.map((plan) => (
          <li key={plan.id}>
            <PlanRow
              workspaceId={workspaceId}
              plan={plan}
              showUnit={showUnit}
              onEdit={() => setEditing(plan)}
              onDelete={() => setDeleting(plan)}
            />
          </li>
        ))}
      </ListRows>
      <PlanFormDialog
        workspaceId={workspaceId}
        plan={editing}
        open={editing !== null}
        onOpenChange={(open) => !open && setEditing(null)}
      />
      <ConfirmDelete
        name={deleting?.name ?? ""}
        description={t("service:plans.deleteDescription")}
        pending={mutations.remove.isPending}
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        onConfirm={() =>
          deleting &&
          mutations.remove.mutate(deleting.id, {
            onSuccess: () => setDeleting(null),
            onError: (caught) =>
              toast.error(errorText(caught, t("service:plans.saveError"))),
          })
        }
      />
    </>
  );
}

function PlanRow({
  workspaceId,
  plan,
  showUnit,
  onEdit,
  onDelete,
}: {
  workspaceId: string;
  plan: ServicePlan;
  showUnit?: boolean;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  const day = useDay();
  const every = usePlanEvery();
  const { canUpdateServiceUnits, canCreateServiceJobs } =
    useWorkspacePermission();
  const mutations = usePlanMutations(workspaceId);
  const canEdit = canUpdateServiceUnits();
  const canRun = canCreateServiceJobs() && plan.active;
  const failed = (caught: unknown) =>
    toast.error(errorText(caught, t("service:plans.saveError")));
  const run = () =>
    mutations.run.mutate(plan.id, {
      onSuccess: (result) =>
        result.made && result.number
          ? toast.success(
              t("service:plans.toast.jobMade", { number: result.number }),
            )
          : toast.info(t("service:plans.toast.jobOpen")),
      onError: failed,
    });
  const toggle = () =>
    mutations.update.mutate(
      { planId: plan.id, input: { active: !plan.active } },
      { onError: failed },
    );

  const title = showUnit ? (
    <span className="flex min-w-0 flex-wrap items-center gap-x-2">
      <Link
        to="/dashboard/workspace/$workspaceId/service/units/$unitId"
        params={{ workspaceId, unitId: plan.unit.id }}
        className={TEXT_LINK}
      >
        {plan.unit.name}
      </Link>
      <span className="text-muted-foreground">{plan.name}</span>
    </span>
  ) : (
    plan.name
  );

  return (
    <ListRowStatic
      title={title}
      muted={!plan.active}
      meta={
        <MetaLine
          parts={[
            showUnit && plan.customer.name,
            every(plan),
            plan.nextDueOn &&
              t("service:plans.list.nextDue", { date: day(plan.nextDueOn) }),
            plan.hoursLeft !== null &&
              t("service:plans.list.hoursLeft", { hours: plan.hoursLeft }),
            !plan.active && t("service:plans.list.paused"),
            plan.due && plan.active && (
              <Badge key="due" variant="warning">
                {t("service:plans.list.due")}
              </Badge>
            ),
            plan.lastJob &&
              jobLink(
                workspaceId,
                plan.lastJob.id,
                plan.lastJob.number,
                TEXT_LINK,
              ),
          ]}
        />
      }
      actions={
        (canEdit || canRun) && (
          <Menu>
            <MenuTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t("service:plans.list.actionsFor", {
                    name: plan.name,
                  })}
                  title={t("service:plans.list.actionsFor", {
                    name: plan.name,
                  })}
                />
              }
            >
              <MoreHorizontal aria-hidden />
            </MenuTrigger>
            <MenuPopup align="end">
              {canRun && (
                <MenuItem onClick={run} disabled={mutations.run.isPending}>
                  <Play aria-hidden />
                  {t("service:plans.actions.run")}
                </MenuItem>
              )}
              {canEdit && (
                <>
                  <MenuItem onClick={onEdit}>
                    <Pencil aria-hidden />
                    {t("service:plans.actions.edit")}
                  </MenuItem>
                  <MenuItem onClick={toggle}>
                    <Power aria-hidden />
                    {plan.active
                      ? t("service:plans.actions.pause")
                      : t("service:plans.actions.resume")}
                  </MenuItem>
                  <MenuSeparator />
                  <MenuItem variant="destructive" onClick={onDelete}>
                    <Trash2 aria-hidden />
                    {t("service:plans.actions.delete")}
                  </MenuItem>
                </>
              )}
            </MenuPopup>
          </Menu>
        )
      }
    />
  );
}

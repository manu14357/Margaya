import { Link, useNavigate } from "@tanstack/react-router";
import { Pause, Pencil, Play, Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ChecklistDraftButton } from "@/components/ai-plant/checklist-draft";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import WorkspaceLayout from "@/components/common/workspace-layout";
import PageTitle from "@/components/page-title";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { AppGate } from "@/components/workspace-apps/app-gate";
import type { MaintenancePlan } from "@/fetchers/maintenance/maintenance";
import {
  useDeletePlan,
  useGeneratePlanNow,
  useUpdatePlan,
} from "@/hooks/mutations/maintenance/use-maintenance-mutations";
import {
  useOrders,
  usePlan,
} from "@/hooks/queries/maintenance/use-maintenance";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { HttpError } from "@/lib/http-error";
import { formatDay } from "@/lib/maintenance/datetime";
import { toast } from "@/lib/toast";
import {
  EmptyState,
  errorText,
  HeaderAction,
  ListRowLink,
  LoadError,
  type MoreAction,
  MoreActions,
  OrderStatusBadge,
  PropertyPanel,
  PropertyRow,
  RecordHeader,
  RecordLayout,
  RecordSection,
  RecordSkeleton,
  SectionEmpty,
  SectionList,
  useFormatMinutes,
  useMaintenanceLabels,
} from "./maintenance-common";
import { PlanFormDialog } from "./plan-form-dialog";
import { usePlanRhythm } from "./plans-tab";
import { SparePartsSection } from "./spare-parts-section";

export default function PlanDetailPage({
  workspaceId,
  planId,
}: {
  workspaceId: string;
  planId: string;
}) {
  return (
    <AppGate workspaceId={workspaceId} appKey="maintenance">
      <PlanDetail workspaceId={workspaceId} planId={planId} />
    </AppGate>
  );
}

function PlanDetail({
  workspaceId,
  planId,
}: {
  workspaceId: string;
  planId: string;
}) {
  const { t } = useTranslation();
  const plan = usePlan(planId);
  const back = (
    <TopBarBack
      label={t("maintenance:detail.backToPlans")}
      link={
        <Link
          to="/dashboard/workspace/$workspaceId/maintenance"
          params={{ workspaceId }}
          search={{ tab: "plans" }}
        />
      }
    />
  );
  if (plan.isPending) {
    return (
      <WorkspaceLayout title={t("maintenance:title")} back={back}>
        <RecordSkeleton />
      </WorkspaceLayout>
    );
  }
  const status = plan.error instanceof HttpError ? plan.error.status : 0;
  const missing = status === 404;
  const denied = status === 403;
  // A failed refresh keeps the page and what is typed in it.
  if (plan.isError && (missing || denied || !plan.data)) {
    return (
      <WorkspaceLayout title={t("maintenance:title")} back={back}>
        {missing ? (
          <EmptyState
            title={t("maintenance:detail.planMissingTitle")}
            description={t("maintenance:detail.planMissingDescription")}
          />
        ) : denied ? (
          <EmptyState
            title={t("maintenance:common.noAccessTitle")}
            description={t("maintenance:common.noAccess")}
          />
        ) : (
          <LoadError onRetry={() => void plan.refetch()} />
        )}
      </WorkspaceLayout>
    );
  }
  return <PlanView workspaceId={workspaceId} plan={plan.data} back={back} />;
}

function PlanView({
  workspaceId,
  plan,
  back,
}: {
  workspaceId: string;
  plan: MaintenancePlan;
  back: React.ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const labels = useMaintenanceLabels();
  const rhythm = usePlanRhythm();
  const minutes = useFormatMinutes();
  const navigate = useNavigate();
  const { canUpdateMaintenance, canDeleteMaintenance } =
    useWorkspacePermission();
  const generate = useGeneratePlanNow();
  const update = useUpdatePlan();
  const remove = useDeletePlan();
  const orders = useOrders(workspaceId, {
    planId: plan.id,
    status: "all",
    limit: 20,
  });
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const onGenerate = () =>
    generate.mutate(plan.id, {
      onSuccess: (result) =>
        toast.success(
          result.created > 0
            ? t("maintenance:plans.generated", { count: result.created })
            : t("maintenance:plans.nothingDue"),
        ),
      onError: (caught) =>
        toast.error(errorText(caught, t("maintenance:plans.generateError"))),
    });
  const onToggle = () =>
    update.mutate(
      { id: plan.id, json: { active: !plan.active } },
      {
        onSuccess: () =>
          toast.success(
            plan.active
              ? t("maintenance:plans.pausedToast")
              : t("maintenance:plans.resumed"),
          ),
        onError: (caught) =>
          toast.error(errorText(caught, t("maintenance:planForm.saveError"))),
      },
    );
  const onDelete = async () => {
    try {
      await remove.mutateAsync(plan.id);
      toast.success(t("maintenance:plans.deleted", { name: plan.name }));
      setConfirming(false);
      void navigate({
        to: "/dashboard/workspace/$workspaceId/maintenance",
        params: { workspaceId },
        search: { tab: "plans" },
      });
    } catch (caught) {
      toast.error(errorText(caught, t("maintenance:plans.deleteError")));
    }
  };

  const pauseLabel = plan.active
    ? t("maintenance:plans.pause")
    : t("maintenance:plans.resume");
  const canGenerate = plan.active && Boolean(plan.project);
  // The one primary action (Edit), then the rest behind "More actions".
  const more: MoreAction[] = [];
  if (canUpdateMaintenance()) {
    more.push(
      {
        id: "generate",
        label: t("maintenance:plans.generateNow"),
        icon: Play,
        disabled: !canGenerate || generate.isPending,
        onSelect: onGenerate,
      },
      {
        id: "pause",
        label: pauseLabel,
        icon: plan.active ? Pause : Play,
        disabled: update.isPending,
        onSelect: onToggle,
      },
    );
  }
  if (canDeleteMaintenance())
    more.push({
      id: "delete",
      label: t("maintenance:common.delete"),
      icon: Trash2,
      destructive: true,
      onSelect: () => setConfirming(true),
    });

  return (
    <>
      <PageTitle title={plan.name} />
      <WorkspaceLayout
        title={plan.name}
        back={back}
        headerActions={
          <>
            {canUpdateMaintenance() && (
              <HeaderAction
                icon={Pencil}
                variant="outline"
                tip="page.primary"
                label={t("maintenance:common.edit")}
                onClick={() => setEditing(true)}
              />
            )}
            <MoreActions actions={more} />
          </>
        }
      >
        <RecordLayout
          header={
            <RecordHeader
              eyebrow={
                <>
                  {!plan.active && (
                    <Badge variant="secondary">
                      {t("maintenance:plans.paused")}
                    </Badge>
                  )}
                  {!plan.project && (
                    <Badge variant="warning">
                      {t("maintenance:plans.noProject")}
                    </Badge>
                  )}
                  <span className="text-muted-foreground text-xs">
                    {rhythm(plan)}
                  </span>
                </>
              }
              title={plan.name}
              meta={
                plan.active && plan.nextDueDate ? (
                  <span>
                    {t("maintenance:plans.nextDue", {
                      date: formatDay(plan.nextDueDate, i18n.language),
                    })}
                  </span>
                ) : undefined
              }
            />
          }
          aside={
            <PropertyPanel title={t("maintenance:detail.properties")}>
              <PropertyRow label={t("maintenance:planForm.frequency")}>
                {rhythm(plan)}
              </PropertyRow>
              <PropertyRow label={t("maintenance:plans.next")}>
                {plan.active
                  ? formatDay(plan.nextDueDate, i18n.language)
                  : t("maintenance:plans.paused")}
              </PropertyRow>
              {plan.usage && (
                <PropertyRow label={t("maintenance:planForm.usage.label")}>
                  {plan.usage.meter === "run_hours"
                    ? t("maintenance:plans.usageHours", {
                        used: plan.usage.used,
                        every: plan.usage.every,
                      })
                    : t("maintenance:plans.usagePieces", {
                        used: plan.usage.used,
                        every: plan.usage.every,
                      })}
                </PropertyRow>
              )}
              <PropertyRow label={t("maintenance:planForm.assignee")}>
                {plan.assigneeName ?? t("maintenance:orders.unassigned")}
              </PropertyRow>
              <PropertyRow label={t("maintenance:planForm.project")}>
                {plan.project?.name ?? t("maintenance:plans.noProject")}
              </PropertyRow>
              <PropertyRow label={t("maintenance:orderForm.workCenter")}>
                {plan.workCenter ? (
                  <Link
                    className="rounded-sm underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    to="/dashboard/workspace/$workspaceId/maintenance/work-centers/$workCenterId"
                    params={{ workspaceId, workCenterId: plan.workCenter.id }}
                  >
                    {plan.workCenter.name}
                  </Link>
                ) : (
                  "—"
                )}
              </PropertyRow>
              <PropertyRow label={t("maintenance:orderForm.asset")}>
                {plan.asset ? `${plan.asset.code} · ${plan.asset.name}` : "—"}
              </PropertyRow>
              <PropertyRow label={t("maintenance:orderForm.priority")}>
                {labels.priority[plan.priority] ?? plan.priority}
              </PropertyRow>
              <PropertyRow label={t("maintenance:planForm.checklist")}>
                {plan.checklistName ?? "—"}
              </PropertyRow>
              <PropertyRow label={t("maintenance:planForm.leadDays")}>
                {String(plan.leadDays)}
              </PropertyRow>
              <PropertyRow label={t("maintenance:planForm.skipNonWorkingDays")}>
                {plan.skipNonWorkingDays
                  ? t("maintenance:common.yes")
                  : t("maintenance:common.no")}
              </PropertyRow>
              <PropertyRow label={t("maintenance:planForm.estimatedMinutes")}>
                {minutes(plan.estimatedMinutes)}
              </PropertyRow>
              <PropertyRow label={t("maintenance:planForm.takesOffline")}>
                {plan.takesOffline
                  ? t("maintenance:common.yes")
                  : t("maintenance:common.no")}
              </PropertyRow>
            </PropertyPanel>
          }
        >
          <RecordSection
            id="plan-procedure"
            title={t("maintenance:planForm.procedure")}
          >
            {plan.description ? (
              <p className="whitespace-pre-wrap break-words rounded-lg border border-border bg-card px-3 py-2.5 text-sm">
                {plan.description}
              </p>
            ) : (
              <SectionEmpty>{t("maintenance:plans.noProcedure")}</SectionEmpty>
            )}
            {canUpdateMaintenance() && plan.project && (
              <ChecklistDraftButton
                workspaceId={workspaceId}
                projectId={plan.project.id}
                owner={{
                  kind: "plan",
                  id: plan.id,
                  checklistId: plan.checklistId,
                }}
              />
            )}
          </RecordSection>
          {plan.parts && (
            <RecordSection
              id="plan-parts"
              title={t("maintenance:planForm.parts")}
            >
              <SectionList>
                {plan.parts
                  .split("\n")
                  .map((part) => part.trim())
                  .filter(Boolean)
                  .map((part, index) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: lines may repeat
                    <li key={index} className="px-3 py-2 text-sm">
                      {part}
                    </li>
                  ))}
              </SectionList>
            </RecordSection>
          )}
          <SparePartsSection
            workspaceId={workspaceId}
            owner={{ kind: "plan", id: plan.id }}
          />
          <RecordSection
            id="plan-orders"
            title={t("maintenance:plans.recentOrders")}
          >
            {orders.isPending ? (
              <Skeleton className="h-16 w-full" />
            ) : orders.isError ? (
              <LoadError onRetry={() => void orders.refetch()} />
            ) : (orders.data?.items.length ?? 0) === 0 ? (
              <SectionEmpty>{t("maintenance:plans.noOrdersYet")}</SectionEmpty>
            ) : (
              <SectionList>
                {orders.data?.items.map((order) => (
                  <li key={order.id}>
                    <ListRowLink
                      link={
                        <Link
                          to="/dashboard/workspace/$workspaceId/maintenance/orders/$orderId"
                          params={{ workspaceId, orderId: order.id }}
                        />
                      }
                      number={order.number}
                      title={
                        order.occurrenceDate
                          ? t("maintenance:plans.dueOn", {
                              date: formatDay(
                                order.occurrenceDate,
                                i18n.language,
                              ),
                            })
                          : order.task.title
                      }
                      meta={<OrderStatusBadge status={order.status} />}
                    />
                  </li>
                ))}
              </SectionList>
            )}
          </RecordSection>
        </RecordLayout>
      </WorkspaceLayout>
      <PlanFormDialog
        workspaceId={workspaceId}
        plan={plan}
        open={editing}
        onOpenChange={setEditing}
      />
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("maintenance:plans.deleteTitle", { name: plan.name })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("maintenance:plans.deleteDescription")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="ghost" />}>
              {t("maintenance:common.cancel")}
            </AlertDialogClose>
            <Button
              variant="destructive"
              loading={remove.isPending}
              onClick={() => void onDelete()}
            >
              {t("maintenance:common.delete")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

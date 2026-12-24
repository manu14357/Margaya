import { Link, useNavigate } from "@tanstack/react-router";
import { Megaphone, Pencil, Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Explain } from "@/components/ai-plant/explanation";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import WorkspaceLayout from "@/components/common/workspace-layout";
import PageTitle from "@/components/page-title";
import { RecordRisks } from "@/components/quality/risks/record-risks";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { AppGate } from "@/components/workspace-apps/app-gate";
import { describeMachineLife } from "@/fetchers/ai/plant";
import type { WorkCenter } from "@/fetchers/maintenance/maintenance";
import {
  useOrders,
  usePlans,
  useWorkCenter,
  useWorkCenterSummary,
} from "@/hooks/queries/maintenance/use-maintenance";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { HttpError } from "@/lib/http-error";
import { formatDay, formatWhen } from "@/lib/maintenance/datetime";
import { MachineSection } from "./machine-section";
import {
  DownBadge,
  EmptyState,
  HeaderAction,
  ListRowLink,
  LoadError,
  MetaLine,
  type MoreAction,
  MoreActions,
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
import { OrderFormDialog } from "./order-form-dialog";
import { OrderRow } from "./orders-tab";
import { usePlanRhythm } from "./plans-tab";
import { WorkCenterFormDialog } from "./work-center-dialogs";

export default function WorkCenterDetailPage({
  workspaceId,
  workCenterId,
}: {
  workspaceId: string;
  workCenterId: string;
}) {
  return (
    <AppGate workspaceId={workspaceId} appKey="maintenance">
      <WorkCenterDetail workspaceId={workspaceId} workCenterId={workCenterId} />
    </AppGate>
  );
}

function WorkCenterDetail({
  workspaceId,
  workCenterId,
}: {
  workspaceId: string;
  workCenterId: string;
}) {
  const { t } = useTranslation();
  const center = useWorkCenter(workCenterId);
  const back = (
    <TopBarBack
      label={t("maintenance:detail.backToWorkCenters")}
      link={
        <Link
          to="/dashboard/workspace/$workspaceId/maintenance"
          params={{ workspaceId }}
          search={{ tab: "workCenters" }}
        />
      }
    />
  );
  if (center.isPending) {
    return (
      <WorkspaceLayout title={t("maintenance:title")} back={back}>
        <RecordSkeleton />
      </WorkspaceLayout>
    );
  }
  const status = center.error instanceof HttpError ? center.error.status : 0;
  const missing = status === 404;
  const denied = status === 403;
  // A failed refresh keeps the page and what is typed in it.
  if (center.isError && (missing || denied || !center.data)) {
    return (
      <WorkspaceLayout title={t("maintenance:title")} back={back}>
        {missing ? (
          <EmptyState
            title={t("maintenance:detail.workCenterMissingTitle")}
            description={t("maintenance:detail.workCenterMissingDescription")}
          />
        ) : denied ? (
          <EmptyState
            title={t("maintenance:common.noAccessTitle")}
            description={t("maintenance:common.noAccess")}
          />
        ) : (
          <LoadError onRetry={() => void center.refetch()} />
        )}
      </WorkspaceLayout>
    );
  }
  return (
    <WorkCenterView
      workspaceId={workspaceId}
      center={center.data}
      back={back}
    />
  );
}

function WorkCenterView({
  workspaceId,
  center,
  back,
}: {
  workspaceId: string;
  center: WorkCenter;
  back: React.ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const labels = useMaintenanceLabels();
  const minutes = useFormatMinutes();
  const navigate = useNavigate();
  const {
    canManageWorkCenters,
    canReadMaintenance,
    canCreateMaintenance,
    canCreateTasks,
    canReadMachines,
  } = useWorkspacePermission();
  const summary = useWorkCenterSummary(center.id, canReadMaintenance());
  const orders = useOrders(
    workspaceId,
    { workCenterId: center.id, status: "active" },
    canReadMaintenance(),
  );
  const closed = useOrders(
    workspaceId,
    { workCenterId: center.id, status: "closed", limit: 10 },
    canReadMaintenance(),
  );
  const plans = usePlans(
    workspaceId,
    { workCenterId: center.id, active: "all" },
    canReadMaintenance(),
  );
  const rhythm = usePlanRhythm();
  const [editing, setEditing] = useState(false);
  const [raising, setRaising] = useState(false);
  // The one primary action (Raise order), then the rest behind "More
  // actions".
  const more: MoreAction[] = [];
  if (canCreateMaintenance() && canCreateTasks() && center.active)
    more.push({
      id: "report",
      label: t("maintenance:actions.report"),
      icon: Megaphone,
      render: (
        <Link
          to="/dashboard/workspace/$workspaceId/maintenance/request"
          params={{ workspaceId }}
          search={{ workCenterId: center.id }}
        />
      ),
    });
  if (canManageWorkCenters())
    more.push({
      id: "edit",
      label: t("maintenance:common.edit"),
      icon: Pencil,
      onSelect: () => setEditing(true),
    });

  return (
    <>
      <PageTitle title={center.name} />
      <WorkspaceLayout
        title={center.name}
        back={back}
        headerActions={
          <>
            {canCreateMaintenance() && canCreateTasks() && center.active && (
              <HeaderAction
                icon={Plus}
                label={t("maintenance:actions.raise")}
                onClick={() => setRaising(true)}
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
                  {center.active ? (
                    <DownBadge down={center.down} />
                  ) : (
                    <Badge variant="secondary">
                      {t("maintenance:workCenters.inactive")}
                    </Badge>
                  )}
                  {center.alwaysOn && (
                    <span className="text-muted-foreground text-xs">
                      {t("maintenance:workCenters.alwaysOnBadge")}
                    </span>
                  )}
                </>
              }
              title={center.name}
              meta={
                center.down && center.downSince ? (
                  <span>
                    {t("maintenance:scoreboard.downSince", {
                      time: formatWhen(center.downSince, i18n.language),
                    })}
                  </span>
                ) : undefined
              }
            />
          }
          aside={
            <PropertyPanel title={t("maintenance:detail.properties")}>
              <PropertyRow label={t("maintenance:workCenters.department")}>
                {center.department ?? "—"}
              </PropertyRow>
              <PropertyRow label={t("maintenance:workCenters.machine")}>
                {center.asset ? (
                  <Link
                    className="rounded-sm underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    to="/dashboard/workspace/$workspaceId/assets/$assetId"
                    params={{ workspaceId, assetId: center.asset.id }}
                  >
                    {`${center.asset.code} · ${center.asset.name}`}
                  </Link>
                ) : (
                  "—"
                )}
              </PropertyRow>
              <PropertyRow label={t("maintenance:workCenters.timeUnit")}>
                {labels.timeUnit[center.defaultTimeUnit]}
              </PropertyRow>
              <PropertyRow label={t("maintenance:workCenters.processes")}>
                {center.processes.length > 0
                  ? center.processes.map((item) => item.name).join(", ")
                  : "—"}
              </PropertyRow>
              {summary.data && (
                <>
                  <PropertyRow label={t("maintenance:summary.next")}>
                    {summary.data.nextPlanned
                      ? `${summary.data.nextPlanned.name} · ${formatDay(summary.data.nextPlanned.date, i18n.language)}`
                      : "—"}
                  </PropertyRow>
                  <PropertyRow label={t("maintenance:summary.downtime")}>
                    {minutes(summary.data.downtimeMinutes)}
                  </PropertyRow>
                  <PropertyRow label={t("maintenance:summary.mttr")}>
                    {minutes(summary.data.mttrMinutes)}
                  </PropertyRow>
                </>
              )}
            </PropertyPanel>
          }
        >
          {canReadMaintenance() && (
            <Explain
              key={center.id}
              workspaceId={workspaceId}
              app="maintenance"
              label={t("ai:plant.life.button")}
              empty={t("ai:plant.life.empty")}
              run={(locale, signal) =>
                describeMachineLife(center.id, locale, signal)
              }
            />
          )}
          {center.description && (
            <RecordSection
              id="wc-notes"
              title={t("maintenance:workCenters.notes")}
            >
              <p className="whitespace-pre-wrap break-words rounded-lg border border-border bg-card px-3 py-2.5 text-sm">
                {center.description}
              </p>
            </RecordSection>
          )}
          {canReadMachines() && (
            <MachineSection
              workspaceId={workspaceId}
              workCenterId={center.id}
            />
          )}
          {canReadMaintenance() && (
            <RecordSection
              id="wc-open-orders"
              title={t("maintenance:summary.openOrders")}
            >
              {orders.isPending ? (
                <Skeleton className="h-16 w-full" />
              ) : orders.isError ? (
                <LoadError onRetry={() => void orders.refetch()} />
              ) : (orders.data?.items.length ?? 0) === 0 ? (
                <SectionEmpty>
                  {t("maintenance:summary.noOpenOrders")}
                </SectionEmpty>
              ) : (
                <SectionList>
                  {orders.data?.items.map((order) => (
                    <OrderRow
                      key={order.id}
                      workspaceId={workspaceId}
                      order={order}
                    />
                  ))}
                </SectionList>
              )}
            </RecordSection>
          )}
          {canReadMaintenance() && (plans.data?.items.length ?? 0) > 0 && (
            <RecordSection id="wc-plans" title={t("maintenance:tabs.plans")}>
              <SectionList>
                {plans.data?.items.map((plan) => (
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
                        <MetaLine
                          parts={[
                            rhythm(plan),
                            plan.active
                              ? t("maintenance:plans.nextDue", {
                                  date: formatDay(
                                    plan.nextDueDate,
                                    i18n.language,
                                  ),
                                })
                              : t("maintenance:plans.paused"),
                          ]}
                        />
                      }
                    />
                  </li>
                ))}
              </SectionList>
            </RecordSection>
          )}
          {canReadMaintenance() && (closed.data?.items.length ?? 0) > 0 && (
            <RecordSection
              id="wc-closed-orders"
              title={t("maintenance:summary.closedOrders")}
            >
              <SectionList>
                {closed.data?.items.map((order) => (
                  <OrderRow
                    key={order.id}
                    workspaceId={workspaceId}
                    order={order}
                  />
                ))}
              </SectionList>
            </RecordSection>
          )}
          <RecordRisks
            workspaceId={workspaceId}
            record={{ type: "work_center", id: center.id }}
          />
        </RecordLayout>
      </WorkspaceLayout>
      <WorkCenterFormDialog
        workspaceId={workspaceId}
        workCenter={center}
        open={editing}
        onOpenChange={setEditing}
      />
      <OrderFormDialog
        workspaceId={workspaceId}
        open={raising}
        onOpenChange={setRaising}
        initial={{
          workCenterId: center.id,
          assetId: center.asset?.id ?? null,
          impact: "down",
        }}
        onSaved={(id) =>
          void navigate({
            to: "/dashboard/workspace/$workspaceId/maintenance/orders/$orderId",
            params: { workspaceId, orderId: id },
          })
        }
      />
    </>
  );
}

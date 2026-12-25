import { Link } from "@tanstack/react-router";
import {
  CalendarRange,
  CircleAlert,
  ListOrdered,
  LoaderCircle,
  RefreshCw,
  SearchX,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import ViewChoice from "@/components/calendar/view-choice";
import { PageActions } from "@/components/common/page-actions";
import {
  EmptyState,
  errorText,
  HeaderAction,
  ListToolbar,
  LoadError,
  MoreActions,
  RowsSkeleton,
  ToolbarSearch,
} from "@/components/maintenance/maintenance-common";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import type { SchedulePlan } from "@/fetchers/scheduling/schedule";
import { usePlanMutations } from "@/hooks/mutations/scheduling/use-schedule-mutations";
import { usePlan } from "@/hooks/queries/scheduling/use-schedule";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatRelativeTime } from "@/lib/format";
import type { ModuleTabProps } from "@/lib/module-search";
import {
  isTimelineZoom,
  type TimelineZoom,
  timelineScale,
  windowFor,
} from "@/lib/schedule/timeline";
import { addDays, dayOf, isDay } from "@/lib/schedule/zoned";
import { toast } from "@/lib/toast";
import { useUserPreferencesStore } from "@/store/user-preferences";
import { WorkCenterName } from "./hours-popover";
import {
  LateToggle,
  NoWorkCenters,
  PeriodNav,
  ProjectedFinish,
  SiteFilter,
  useMinute,
  usePlanZone,
  useSearchText,
} from "./schedule-ui";
import { type ScheduleFormat, useScheduleFormat } from "./schedule-words";
import {
  TimelineChart,
  type TimelineHandle,
  TimelineLegend,
} from "./timeline-chart";
import {
  centerLanes,
  type Lane,
  type LaneBar,
  matches,
  orderLanes,
  unplaced,
} from "./timeline-lanes";
import { UnplacedSheet } from "./unplaced-sheet";
import { WhySheet } from "./why-sheet";

/** Only late orders, or everything. */
function narrowed(plan: SchedulePlan, lateOnly: boolean): SchedulePlan {
  if (!lateOnly) return plan;
  const orders = plan.orders.filter(({ late }) => late);
  const ids = new Set(orders.map(({ id }) => id));
  return {
    ...plan,
    orders,
    operations: plan.operations.filter(({ orderId }) => ids.has(orderId)),
  };
}

/** How fresh the plan is, and what it could not do. */
function PlanStatus({
  plan,
  lateCount,
  lateOnly,
  onLateOnly,
  unplacedCount,
  onUnplaced,
}: {
  plan: SchedulePlan;
  lateCount: number;
  lateOnly: boolean;
  onLateOnly: (only: boolean) => void;
  unplacedCount: number;
  onUnplaced: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { run, planning, staleOrders } = plan;
  const parts = [
    planning ? (
      <span key="planning" className="inline-flex items-center gap-1.5">
        <LoaderCircle
          aria-hidden
          className="size-3.5 animate-spin motion-reduce:animate-none"
        />
        {t("scheduling:timeline.planning")}
      </span>
    ) : run?.outcome === "failed" ? (
      <span
        key="failed"
        className="inline-flex items-center gap-1.5 text-destructive-foreground"
      >
        <CircleAlert aria-hidden className="size-3.5" />
        {t("scheduling:timeline.failed")}
      </span>
    ) : run ? (
      <span key="planned">
        {t("scheduling:timeline.planned", {
          ago: formatRelativeTime(
            run.finishedAt ?? run.startedAt,
            i18n.language,
          ),
        })}
      </span>
    ) : (
      <span key="never">{t("scheduling:timeline.notPlanned")}</span>
    ),
    !planning && run && staleOrders > 0 && (
      <span key="stale">
        {t("scheduling:timeline.stale", { count: staleOrders })}
      </span>
    ),
  ];
  return (
    <div
      className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-border/80 border-b px-3 py-1.5 text-muted-foreground text-xs sm:px-4"
      data-slot="plan-status"
    >
      <p role="status" className="flex flex-wrap gap-x-3">
        {parts}
      </p>
      {(lateCount > 0 || unplacedCount > 0 || lateOnly) && (
        <div className="flex flex-wrap items-center gap-2 pointer-coarse:gap-3 sm:ms-auto">
          <LateToggle
            count={lateCount}
            pressed={lateOnly}
            onChange={onLateOnly}
          />
          {unplacedCount > 0 && (
            <Button variant="outline" size="xs" onClick={onUnplaced}>
              {t("scheduling:timeline.unplaced", { count: unplacedCount })}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function OrderName({
  lane,
  format,
  short,
}: {
  lane: Lane;
  format: ScheduleFormat;
  short: boolean;
}) {
  const order = lane.order;
  if (!order) return null;
  return (
    <span className="flex min-w-0 flex-col">
      <span
        className="truncate text-[13px] leading-[18px]"
        title={`${order.number} ${order.item.name}`}
      >
        <span className="font-medium">{order.number}</span>{" "}
        <span className="text-muted-foreground max-sm:block max-sm:truncate max-sm:text-[11px]">
          {order.item.name}
        </span>
      </span>
      {order.projectedEnd && (
        <span className="truncate text-[11px] text-muted-foreground">
          <ProjectedFinish
            date={format.dayOfInstant(order.projectedEnd)}
            late={order.late}
            short={short}
          />
        </span>
      )}
    </span>
  );
}

/** When each operation is planned, by work center or by order. */
export function TimelineTab({
  workspaceId,
  search,
  onSearchChange,
}: ModuleTabProps) {
  const { t } = useTranslation();
  const now = useMinute();
  const [zone, takeZone] = usePlanZone();
  const weekStartsOn = useUserPreferencesStore((state) => state.weekStartsOn);
  const phone = useMediaQuery("(max-width: 639px)");
  const { canUpdateSchedule, canUpdateWorkOrders } = useWorkspacePermission();
  const format = useScheduleFormat(zone);
  const chart = useRef<TimelineHandle>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [listing, setListing] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const { run, publish } = usePlanMutations(workspaceId);

  const view = search.view === "orders" ? "orders" : "centers";
  // "kind" is free here: the address has no key of its own for a zoom.
  const zoom: TimelineZoom = isTimelineZoom(search.kind) ? search.kind : "week";
  const lateOnly = search.status === "late";
  const day = windowFor(
    isDay(search.from) ? search.from : undefined,
    dayOf(now, zone),
    zoom,
  );
  const scale = useMemo(
    () => timelineScale(day, zoom, zone, weekStartsOn),
    [day, zoom, zone, weekStartsOn],
  );
  const onQ = useCallback(
    (q: string) => onSearchChange({ q }),
    [onSearchChange],
  );
  const [text, setText] = useSearchText(search.q, onQ);

  const first = scale.days[0]?.day ?? day;
  const last = scale.days.at(-1)?.day ?? day;
  const plan = usePlan(workspaceId, {
    ...(search.siteId ? { siteId: search.siteId } : {}),
    // Whole days around the window, whatever zone it turns out to be in.
    from: `${addDays(first, -1)}T00:00:00.000Z`,
    to: `${addDays(last, 2)}T00:00:00.000Z`,
  });
  const zoneOfPlan = plan.data?.timeZone;
  useEffect(() => takeZone(zoneOfPlan), [takeZone, zoneOfPlan]);

  const shown = useMemo(
    () => plan.data && narrowed(plan.data, lateOnly),
    [plan.data, lateOnly],
  );
  const lanes = useMemo(() => {
    if (!shown) return [];
    return view === "orders"
      ? orderLanes(shown, scale, search.q)
      : centerLanes(shown, scale, search.q);
  }, [shown, scale, view, search.q]);
  const orders = useMemo(
    () => new Map((plan.data?.orders ?? []).map((order) => [order.id, order])),
    [plan.data],
  );
  const waiting = useMemo(
    () =>
      shown
        ? unplaced(shown).filter((operation) =>
            matches(search.q ?? "", operation, orders.get(operation.orderId)),
          )
        : [],
    [shown, search.q, orders],
  );

  const labels = {
    chart: t("scheduling:timeline.chart"),
    rail:
      view === "orders"
        ? t("scheduling:timeline.orders")
        : t("scheduling:timeline.centers"),
    down: t("scheduling:timeline.down"),
    maintenance: t("scheduling:timeline.maintenance"),
    busy: t("scheduling:timeline.busy"),
    now: t("scheduling:timeline.now"),
    due: t("scheduling:timeline.due"),
    late: t("scheduling:parts.late"),
    behind: t("scheduling:timeline.behind"),
    closed: t("scheduling:timeline.closed"),
  };
  const barWords = useCallback(
    ({ operation, order }: LaneBar) =>
      [
        t("scheduling:timeline.bar", {
          operation: operation.name,
          order: order?.number ?? "",
          from: format.when(operation.start ?? 0),
          to: format.when(operation.end ?? 0),
        }),
        order?.item.name,
        operation.assignee?.name,
        order?.late && t("scheduling:parts.late"),
        operation.behindTarget && t("scheduling:timeline.behind"),
      ]
        .filter(Boolean)
        .join(" · "),
    [t, format],
  );
  const barText = useCallback(
    ({ operation, order }: LaneBar) =>
      view === "orders"
        ? operation.name
        : `${order?.number ?? ""} ${operation.name}`.trim(),
    [view],
  );
  const railOf = (lane: Lane) =>
    lane.workCenter ? (
      <WorkCenterName
        workCenter={lane.workCenter}
        scale={scale}
        format={format}
        today={dayOf(now, zone)}
      />
    ) : (
      <OrderName lane={lane} format={format} short={phone} />
    );

  const mayPlan = canUpdateSchedule();
  const planAgain = () =>
    run.mutate(undefined, {
      onSuccess: () => toast.success(t("scheduling:timeline.ran")),
      onError: (error) =>
        toast.error(errorText(error, t("scheduling:timeline.runFailed"))),
    });
  const publishOrder = () =>
    publish.mutate(undefined, {
      onSuccess: ({ workCenters }) => {
        setPublishing(false);
        toast.success(
          t("scheduling:timeline.published", { count: workCenters }),
        );
      },
      onError: (error) =>
        toast.error(errorText(error, t("scheduling:timeline.publishFailed"))),
    });
  const toToday = () => {
    if (search.from) onSearchChange({ from: "" });
    else chart.current?.toNow();
  };
  const filtered = Boolean(search.q || lateOnly || search.siteId);
  const clear = () => {
    setText("");
    onSearchChange({ q: "", status: "", siteId: "" });
  };

  const data = plan.data;
  let body: React.ReactNode;
  if (plan.isError && !data) {
    body = <LoadError onRetry={() => void plan.refetch()} />;
  } else if (!data) {
    body = <RowsSkeleton rows={8} />;
  } else if (data.workCenters.length === 0 && !filtered) {
    body = <NoWorkCenters workspaceId={workspaceId} />;
  } else if (data.orders.length === 0 && !filtered) {
    body = (
      <EmptyState
        icon={<CalendarRange aria-hidden />}
        title={t("scheduling:timeline.empty.title")}
        description={t("scheduling:timeline.empty.description")}
        action={
          <Button
            variant="outline"
            size="sm"
            render={
              <Link
                to="/dashboard/workspace/$workspaceId/production"
                params={{ workspaceId }}
                search={{ tab: "orders" }}
              />
            }
          >
            {t("scheduling:timeline.empty.action")}
          </Button>
        }
      />
    );
  } else if (!data.run && !data.planning) {
    body = (
      <EmptyState
        icon={<CalendarRange aria-hidden />}
        title={t("scheduling:timeline.noPlan.title")}
        description={t("scheduling:timeline.noPlan.description")}
        action={
          mayPlan && (
            <Button size="sm" loading={run.isPending} onClick={planAgain}>
              {t("scheduling:timeline.run")}
            </Button>
          )
        }
      />
    );
  } else {
    body = (
      <>
        <PlanStatus
          plan={data}
          lateCount={data.orders.filter(({ late }) => late).length}
          lateOnly={lateOnly}
          onLateOnly={(only) => onSearchChange({ status: only ? "late" : "" })}
          unplacedCount={waiting.length}
          onUnplaced={() => setListing(true)}
        />
        {data.truncated && (
          <p className="border-border/80 border-b px-3 py-2 text-muted-foreground text-sm sm:px-4">
            {t("scheduling:timeline.truncated")}
          </p>
        )}
        {lanes.length === 0 ? (
          <EmptyState
            icon={<SearchX aria-hidden />}
            title={t("scheduling:timeline.noMatch.title")}
            description={t("scheduling:timeline.noMatch.description")}
            action={
              filtered && (
                <Button variant="outline" size="sm" onClick={clear}>
                  {t("scheduling:parts.clear")}
                </Button>
              )
            }
          />
        ) : (
          <div
            className="flex min-h-96 flex-1 flex-col transition-opacity data-loading:opacity-60"
            data-loading={plan.isPlaceholderData || undefined}
          >
            <TimelineChart
              ref={chart}
              lanes={lanes}
              scale={scale}
              now={now}
              format={format}
              labels={labels}
              railWidth={phone ? 124 : 224}
              rail={railOf}
              barText={barText}
              barWords={barWords}
              openId={openId}
              onOpen={setOpenId}
            />
            <TimelineLegend view={view} labels={labels} />
          </div>
        )}
      </>
    );
  }

  return (
    <>
      <PageActions>
        {mayPlan && (data?.orders.length ?? 0) > 0 && (
          <HeaderAction
            icon={RefreshCw}
            label={t("scheduling:timeline.run")}
            variant="outline"
            tip="page.primary"
            loading={run.isPending}
            onClick={planAgain}
          />
        )}
        <MoreActions
          actions={
            mayPlan &&
            canUpdateWorkOrders() &&
            data?.operations.some(({ suggestedRank }) => suggestedRank !== null)
              ? [
                  {
                    id: "publish",
                    label: t("scheduling:timeline.publish"),
                    icon: ListOrdered,
                    onSelect: () => setPublishing(true),
                  },
                ]
              : []
          }
        />
      </PageActions>
      <ListToolbar>
        <ViewChoice
          label={t("scheduling:timeline.view")}
          value={view}
          onChange={(next) =>
            onSearchChange({ view: next === "orders" ? "orders" : "" })
          }
          options={[
            { value: "centers", label: t("scheduling:timeline.centers") },
            { value: "orders", label: t("scheduling:timeline.orders") },
          ]}
        />
        {/* Beside the rows' choice on phones, at the end on wide screens. */}
        <div className="ms-auto sm:order-last">
          <ViewChoice
            label={t("scheduling:timeline.zoom")}
            value={zoom}
            onChange={(next) =>
              onSearchChange({ kind: next === "week" ? "" : next })
            }
            options={[
              { value: "day", label: t("scheduling:timeline.day") },
              { value: "week", label: t("scheduling:timeline.week") },
              { value: "month", label: t("scheduling:timeline.month") },
            ]}
          />
        </div>
        <ToolbarSearch
          value={text}
          onChange={setText}
          label={t("scheduling:timeline.search")}
        />
        <SiteFilter
          workspaceId={workspaceId}
          value={search.siteId}
          onChange={(siteId) => onSearchChange({ siteId })}
        />
        <PeriodNav
          label={`${format.day(first)} – ${format.day(last)}`}
          onPrevious={() => onSearchChange({ from: scale.previous })}
          onToday={toToday}
          onNext={() => onSearchChange({ from: scale.next })}
        />
      </ListToolbar>
      {body}
      <WhySheet
        workspaceId={workspaceId}
        operationId={openId}
        order={
          orders.get(
            data?.operations.find(({ id }) => id === openId)?.orderId ?? "",
          ) ?? null
        }
        format={format}
        timeZone={zone}
        onClose={() => setOpenId(null)}
      />
      <UnplacedSheet
        open={listing}
        onOpenChange={setListing}
        operations={waiting}
        orders={orders}
        format={format}
        onSelect={(id) => {
          setListing(false);
          setOpenId(id);
        }}
      />
      <AlertDialog open={publishing} onOpenChange={setPublishing}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("scheduling:timeline.publishTitle")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("scheduling:timeline.publishDescription")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="ghost" />}>
              {t("scheduling:why.cancel")}
            </AlertDialogClose>
            <Button loading={publish.isPending} onClick={publishOrder}>
              {t("scheduling:timeline.publishAction")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

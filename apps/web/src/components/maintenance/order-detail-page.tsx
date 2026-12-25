import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  Check,
  Circle,
  CircleCheck,
  CircleDot,
  CircleX,
  Pencil,
  Play,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChecklistDraftButton } from "@/components/ai-plant/checklist-draft";
import { LikelyCauses } from "@/components/ai-plant/likely-causes";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import WorkspaceLayout from "@/components/common/workspace-layout";
import { timeRefusalMessage } from "@/components/costing/time-refusal";
import PageTitle from "@/components/page-title";
import { TaskContractors } from "@/components/people/task-contractors";
import useAuth from "@/components/providers/auth-provider/hooks/use-auth";
import TaskTimer from "@/components/time-entry/task-timer";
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AppGate } from "@/components/workspace-apps/app-gate";
import type {
  MaintenanceOrder,
  OrderImpact,
  UpdateOrderInput,
} from "@/fetchers/maintenance/maintenance";
import {
  useDeleteOrder,
  useUpdateOrder,
} from "@/hooks/mutations/maintenance/use-maintenance-mutations";
import { useUpdateTaskStatus } from "@/hooks/mutations/task/use-update-task-status";
import { invalidateTimeEntries } from "@/hooks/mutations/time-entry/invalidate-time-entries";
import useCreateTimeEntry from "@/hooks/mutations/time-entry/use-create-time-entry";
import { appRecordKeys } from "@/hooks/queries/app-record/use-app-record";
import { useGetColumns } from "@/hooks/queries/column/use-get-columns";
import {
  maintenanceKeys,
  useOrder,
  useWorkCenters,
} from "@/hooks/queries/maintenance/use-maintenance";
import useGetTask from "@/hooks/queries/task/use-get-task";
import { useProjectFeatures } from "@/hooks/use-project-features";
import { ProjectScope } from "@/hooks/use-project-scope";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import { withoutTriage } from "@/lib/column-groups";
import { HttpError } from "@/lib/http-error";
import {
  formatDay,
  formatWhen,
  fromLocalInput,
  toLocalInput,
} from "@/lib/maintenance/datetime";
import {
  type OrderStep,
  orderStepIndex,
  orderStepMoves,
} from "@/lib/maintenance/order-steps";
import { isAssignedTo } from "@/lib/task-assignees";
import { toast } from "@/lib/toast";
import type Task from "@/types/task";
import {
  EmptyState,
  errorText,
  HeaderAction,
  ImpactBadge,
  LoadError,
  MoreActions,
  OptionSelect,
  OrderStatusBadge,
  PropertyRow,
  RecordHeader,
  RecordLayout,
  RecordSection,
  RecordSkeleton,
  useMaintenanceLabels,
} from "./maintenance-common";
import {
  AssetOptions,
  CheckList,
  FailureModeOptions,
  WorkCenterOptions,
} from "./maintenance-pickers";
import {
  ORDER_IMPACTS,
  ORDER_SEVERITIES,
  OrderProperties,
} from "./order-properties";
import { OrderHistory, OrderWorkSections } from "./order-work-sections";
import { SparePartsSection } from "./spare-parts-section";

export default function OrderDetailPage({
  workspaceId,
  orderId,
}: {
  workspaceId: string;
  orderId: string;
}) {
  return (
    <AppGate workspaceId={workspaceId} appKey="maintenance">
      <OrderDetail workspaceId={workspaceId} orderId={orderId} />
    </AppGate>
  );
}

function OrderDetail({
  workspaceId,
  orderId,
}: {
  workspaceId: string;
  orderId: string;
}) {
  const { t } = useTranslation();
  const order = useOrder(orderId);
  const back = (
    <TopBarBack
      label={t("maintenance:detail.backToOrders")}
      link={
        <Link
          to="/dashboard/workspace/$workspaceId/maintenance"
          params={{ workspaceId }}
          search={{ tab: "orders" }}
        />
      }
    />
  );

  if (order.isPending) {
    return (
      <WorkspaceLayout title={t("maintenance:title")} back={back}>
        <RecordSkeleton />
      </WorkspaceLayout>
    );
  }
  const status = order.error instanceof HttpError ? order.error.status : 0;
  const missing = status === 404;
  const denied = status === 403;
  // A failed refresh keeps the page and what is typed in it.
  if (order.isError && (missing || denied || !order.data)) {
    return (
      <WorkspaceLayout title={t("maintenance:title")} back={back}>
        {missing ? (
          <EmptyState
            title={t("maintenance:detail.orderMissingTitle")}
            description={t("maintenance:detail.orderMissingDescription")}
          />
        ) : denied ? (
          <EmptyState
            title={t("maintenance:common.noAccessTitle")}
            description={t("maintenance:common.noAccess")}
          />
        ) : (
          <LoadError onRetry={() => void order.refetch()} />
        )}
      </WorkspaceLayout>
    );
  }
  // The order's project caps what a restricted project's member may do on
  // it, as the API caps it.
  return (
    <ProjectScope projectId={order.data.task.projectId}>
      <OrderView workspaceId={workspaceId} order={order.data} back={back} />
    </ProjectScope>
  );
}

function OrderView({
  workspaceId,
  order,
  back,
}: {
  workspaceId: string;
  order: MaintenanceOrder;
  back: React.ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const remove = useDeleteOrder();
  const update = useUpdateOrder();
  const [editing, setEditing] = useState<"all" | "actuals" | null>(null);
  const [confirming, setConfirming] = useState(false);
  const when = (iso: string | null) => formatWhen(iso, i18n.language);
  const can = new Set(order.allowedActions);
  const editMode = can.has("edit")
    ? "all"
    : can.has("edit_actuals")
      ? "actuals"
      : null;

  const saveFields = (json: UpdateOrderInput) =>
    update.mutate(
      { id: order.id, json },
      {
        onError: (caught) =>
          toast.error(errorText(caught, t("maintenance:detail.saveError"))),
      },
    );

  const onDelete = async () => {
    try {
      await remove.mutateAsync(order.id);
      toast.success(t("maintenance:detail.deleted", { number: order.number }));
      setConfirming(false);
      void navigate({
        to: "/dashboard/workspace/$workspaceId/maintenance",
        params: { workspaceId },
        search: { tab: "orders" },
      });
    } catch (caught) {
      toast.error(errorText(caught, t("maintenance:detail.deleteError")));
    }
  };

  const editLabel =
    editMode === "all"
      ? t("maintenance:detail.edit")
      : t("maintenance:detail.editActuals");

  return (
    <>
      <PageTitle title={`${order.number} · ${order.task.title}`} />
      <WorkspaceLayout
        title={order.number}
        back={back}
        headerActions={
          <>
            {editMode && (
              <HeaderAction
                icon={Pencil}
                variant="outline"
                label={editLabel}
                onClick={() => setEditing(editMode)}
              />
            )}
            <MoreActions
              actions={
                can.has("delete")
                  ? [
                      {
                        id: "delete",
                        label: t("maintenance:detail.delete"),
                        icon: Trash2,
                        destructive: true,
                        onSelect: () => setConfirming(true),
                      },
                    ]
                  : []
              }
            />
          </>
        }
      >
        <RecordLayout
          header={
            <RecordHeader
              eyebrow={
                <>
                  <span className="font-mono text-muted-foreground text-xs">
                    {order.number}
                  </span>
                  <OrderStatusBadge status={order.status} />
                  <ImpactBadge
                    impact={order.impact}
                    closed={
                      order.status === "completed" ||
                      order.status === "cancelled"
                    }
                  />
                  {order.fromFloor && (
                    <Badge variant="outline">
                      {t("maintenance:orders.fromFloor")}
                    </Badge>
                  )}
                </>
              }
              title={order.task.title}
              meta={
                order.planId &&
                order.occurrenceDate && (
                  <Link
                    className="rounded-sm underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    to="/dashboard/workspace/$workspaceId/maintenance/plans/$planId"
                    params={{ workspaceId, planId: order.planId }}
                  >
                    {t("maintenance:detail.fromPlan", {
                      date: formatDay(order.occurrenceDate, i18n.language),
                    })}
                  </Link>
                )
              }
            />
          }
          lead={<OrderProgress workspaceId={workspaceId} order={order} />}
          aside={<OrderProperties workspaceId={workspaceId} order={order} />}
        >
          {editMode === "actuals" && (
            <p className="text-muted-foreground text-xs">
              {t("maintenance:detail.closedHint")}
            </p>
          )}
          <div className="flex min-w-0 flex-wrap items-start gap-2 empty:hidden pointer-coarse:gap-3">
            <LikelyCauses
              workspaceId={workspaceId}
              orderId={order.id}
              projectId={order.task.projectId}
            />
            {can.has("edit") && (
              <ChecklistDraftButton
                workspaceId={workspaceId}
                projectId={order.task.projectId}
                owner={{ kind: "order", id: order.id, taskId: order.task.id }}
              />
            )}
          </div>
          <OrderWorkSections workspaceId={workspaceId} order={order}>
            <RecordSection
              id="order-times"
              title={t("maintenance:detail.times")}
              actions={
                editMode ? (
                  <Button
                    size="xs"
                    variant="ghost"
                    className="gap-1"
                    onClick={() => setEditing(editMode)}
                  >
                    <Pencil className="size-3" aria-hidden />
                    {editMode === "all"
                      ? t("maintenance:common.edit")
                      : t("maintenance:detail.editActuals")}
                  </Button>
                ) : undefined
              }
            >
              <div className="@container/properties rounded-lg border border-border bg-card px-3 py-2">
                <dl className="grid gap-x-6 @xl/properties:grid-cols-2">
                  <PropertyRow label={t("maintenance:detail.plannedStart")}>
                    {when(order.plannedStart)}
                  </PropertyRow>
                  <PropertyRow label={t("maintenance:detail.plannedEnd")}>
                    {when(order.plannedEnd)}
                  </PropertyRow>
                  <PropertyRow label={t("maintenance:detail.actualStart")}>
                    {when(order.actualStart)}
                  </PropertyRow>
                  <PropertyRow label={t("maintenance:detail.actualEnd")}>
                    {when(order.actualEnd)}
                  </PropertyRow>
                </dl>
              </div>
            </RecordSection>
            <RecordSection
              id="order-failure"
              title={t("maintenance:detail.failure")}
            >
              <div className="@container/properties rounded-lg border border-border bg-card px-3 py-2">
                <dl className="grid gap-x-6 @xl/properties:grid-cols-2">
                  <PropertyRow
                    label={t("maintenance:detail.suspectedFailureMode")}
                  >
                    {can.has("edit") ? (
                      <FailureModeOptions
                        workspaceId={workspaceId}
                        label={t("maintenance:detail.suspectedFailureMode")}
                        value={order.suspectedFailureMode?.id ?? null}
                        onChange={(value) =>
                          saveFields({ suspectedFailureModeId: value })
                        }
                      />
                    ) : (
                      (order.suspectedFailureMode?.name ?? "—")
                    )}
                  </PropertyRow>
                  <PropertyRow
                    label={t("maintenance:detail.actualFailureMode")}
                  >
                    {can.has("edit_actuals") ? (
                      <FailureModeOptions
                        workspaceId={workspaceId}
                        label={t("maintenance:detail.actualFailureMode")}
                        value={order.actualFailureMode?.id ?? null}
                        onChange={(value) =>
                          saveFields({ actualFailureModeId: value })
                        }
                      />
                    ) : (
                      (order.actualFailureMode?.name ?? "—")
                    )}
                  </PropertyRow>
                </dl>
              </div>
            </RecordSection>
            <TaskContractors
              workspaceId={workspaceId}
              taskId={order.task.id}
              kind="maintenance"
            />
            <SparePartsSection
              workspaceId={workspaceId}
              owner={{ kind: "order", id: order.id }}
            />
          </OrderWorkSections>
          <OrderHistory workspaceId={workspaceId} orderId={order.id} />
        </RecordLayout>
      </WorkspaceLayout>
      <OrderEditDialog
        workspaceId={workspaceId}
        order={order}
        mode={editing}
        onClose={() => setEditing(null)}
      />
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("maintenance:detail.deleteTitle", { number: order.number })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("maintenance:detail.deleteDescription")}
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
              {t("maintenance:detail.delete")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

const STEP_ICONS: Record<OrderStep, typeof Play> = {
  start: Play,
  complete: Check,
  cancel: X,
  reopen: RotateCcw,
};

/**
 * Where the order stands (waiting, in progress, done) and the moves that
 * take it on. The order's status is its task's column, so each move puts
 * the task in the first column of the matching group; any column can also
 * be picked directly.
 */
function OrderProgress({
  workspaceId,
  order,
}: {
  workspaceId: string;
  order: MaintenanceOrder;
}) {
  const { t } = useTranslation();
  const labels = useMaintenanceLabels();
  const queryClient = useQueryClient();
  const selectId = useId();
  const { canUpdateTasks } = useWorkspacePermission();
  const canMove = canUpdateTasks();
  const columns = useGetColumns(canMove ? order.task.projectId : "");
  const task = useGetTask(canMove ? order.task.id : "");
  const move = useUpdateTaskStatus();
  const [pending, setPending] = useState<string | null>(null);
  const { user } = useAuth();
  const { isEnabled } = useProjectFeatures({
    projectId: order.task.projectId,
    workspaceId,
  });
  const tracksTime = canMove && isEnabled("timeTracking");
  const startTimer = useCreateTimeEntry();

  const index = orderStepIndex(order.status);
  const cancelled = order.status === "cancelled";
  const steps = [
    order.status === "assigned" ? labels.status.assigned : labels.status.open,
    labels.status.in_progress,
    cancelled ? labels.status.cancelled : labels.status.completed,
  ];
  const stepLabel: Record<OrderStep, string> = {
    start: t("maintenance:detail.steps.start"),
    complete: t("maintenance:detail.steps.complete"),
    cancel: t("maintenance:detail.steps.cancel"),
    reopen: t("maintenance:detail.steps.reopen"),
  };
  const columnList = withoutTriage(columns.data ?? []);
  const moves = orderStepMoves(order.status, columnList);
  const current = task.data?.status ?? null;

  // Starting the work starts the clock of the person doing it: not of a
  // planner who moves someone else's order on.
  const mine =
    order.task.assigneeId === null ||
    (task.data ? isAssignedTo(task.data as Task, user?.id) : false);

  const moveTo = async (slug: string, name: string, step?: OrderStep) => {
    if (!task.data || slug === current) return;
    setPending(slug);
    try {
      await move.mutateAsync({ ...(task.data as Task), status: slug });
      toast.success(t("maintenance:detail.movedTo", { column: name }));
      if (step === "start" && tracksTime && mine) {
        startTimer.mutate(
          { taskId: order.task.id, startTime: new Date().toISOString() },
          {
            onSuccess: () =>
              toast.success(t("tasks:timeTracking.timerStarted")),
            onError: (failure) =>
              toast.error(
                timeRefusalMessage(t, failure) ??
                  t("tasks:timeTracking.timerStartError"),
              ),
          },
        );
      }
    } catch (caught) {
      toast.error(errorText(caught, t("maintenance:detail.statusError")));
    } finally {
      setPending(null);
      // The order follows its task; actual times are stamped just after.
      // Closing it stops every timer on it.
      const refresh = () => {
        void queryClient.invalidateQueries({ queryKey: maintenanceKeys.all });
        void queryClient.invalidateQueries({ queryKey: appRecordKeys.all });
        invalidateTimeEntries(queryClient, [order.task.id]);
      };
      refresh();
      setTimeout(refresh, 1500);
    }
  };

  return (
    <RecordSection id="order-progress" title={t("maintenance:detail.progress")}>
      <div className="space-y-3 rounded-lg border border-border bg-card p-3">
        <ol
          aria-label={t("maintenance:detail.progress")}
          className="flex min-w-0 items-center gap-2"
        >
          {steps.map((label, position) => {
            const done = position < index || (position === 2 && index === 2);
            const here = position === index;
            const Icon =
              position === 2 && index === 2
                ? cancelled
                  ? CircleX
                  : CircleCheck
                : done
                  ? CircleCheck
                  : here
                    ? CircleDot
                    : Circle;
            return (
              <li
                key={label}
                aria-current={here ? "step" : undefined}
                className="flex min-w-0 flex-1 items-center gap-2 last:flex-none"
              >
                <span
                  className={cn(
                    "flex min-w-0 items-center gap-1.5 text-xs",
                    here
                      ? "font-semibold text-foreground"
                      : "text-muted-foreground",
                  )}
                >
                  <Icon
                    aria-hidden
                    className={cn(
                      "size-4 shrink-0",
                      here && position === 0 && "text-(--status-unstarted)",
                      here && position === 1 && "text-(--status-started)",
                      position === 2 &&
                        index === 2 &&
                        (cancelled
                          ? "text-(--status-cancelled)"
                          : "text-(--status-completed)"),
                      done && position < index && "text-(--status-completed)",
                    )}
                  />
                  <span className="truncate">{label}</span>
                </span>
                {position < steps.length - 1 && (
                  <span
                    aria-hidden
                    className={cn(
                      "h-px min-w-3 flex-1",
                      position < index
                        ? "bg-(--status-completed)"
                        : "bg-border",
                    )}
                  />
                )}
              </li>
            );
          })}
        </ol>
        {canMove && (
          <div className="flex flex-wrap items-center gap-2">
            {moves.map(({ step, column }, position) => {
              const Icon = STEP_ICONS[step];
              return (
                <Button
                  key={step}
                  size="default"
                  className="pointer-coarse:h-11 max-sm:flex-1"
                  variant={
                    position === 0
                      ? "default"
                      : step === "cancel"
                        ? "ghost"
                        : "outline"
                  }
                  disabled={!task.data || pending !== null}
                  loading={pending === column.slug}
                  onClick={() => void moveTo(column.slug, column.name, step)}
                >
                  <Icon aria-hidden />
                  {stepLabel[step]}
                </Button>
              );
            })}
            {columnList.length > 0 && (
              <div className="flex min-w-0 items-center gap-2 sm:ms-auto">
                <Label
                  htmlFor={selectId}
                  className="shrink-0 font-normal text-muted-foreground text-xs"
                >
                  {t("maintenance:detail.column")}
                </Label>
                <OptionSelect
                  id={selectId}
                  size="sm"
                  value={current}
                  disabled={!task.data || pending !== null}
                  onChange={(slug) => {
                    const column = columnList.find(
                      (item) => item.slug === slug,
                    );
                    if (column) void moveTo(column.slug, column.name);
                  }}
                  options={columnList.map((column) => ({
                    value: column.slug,
                    label: column.name,
                  }))}
                />
              </div>
            )}
          </div>
        )}
        {tracksTime && order.status === "in_progress" && (
          <div className="sm:max-w-sm">
            <TaskTimer taskId={order.task.id} workspaceId={workspaceId} />
          </div>
        )}
        {(columns.isError || task.isError) && (
          <p role="alert" className="text-destructive-foreground text-xs">
            {t("maintenance:detail.statusLoadError")}
          </p>
        )}
      </div>
    </RecordSection>
  );
}

type EditState = {
  impact: OrderImpact;
  severity: MaintenanceOrder["severity"];
  extraWorkCenterIds: string[];
  workCenterId: string | null;
  assetId: string | null;
  plannedStart: string;
  plannedEnd: string;
  actualStart: string;
  actualEnd: string;
  suspectedFailureModeId: string | null;
  actualFailureModeId: string | null;
};

function editState(order: MaintenanceOrder): EditState {
  return {
    impact: order.impact,
    severity: order.severity,
    extraWorkCenterIds: order.extraWorkCenters.map((item) => item.id),
    workCenterId: order.workCenter?.id ?? null,
    assetId: order.asset?.id ?? null,
    plannedStart: toLocalInput(order.plannedStart),
    plannedEnd: toLocalInput(order.plannedEnd),
    actualStart: toLocalInput(order.actualStart),
    actualEnd: toLocalInput(order.actualEnd),
    suspectedFailureModeId: order.suspectedFailureMode?.id ?? null,
    actualFailureModeId: order.actualFailureMode?.id ?? null,
  };
}

/** Edits the record; "actuals" mode is what a closed order still accepts. */
function OrderEditDialog({
  workspaceId,
  order,
  mode,
  onClose,
}: {
  workspaceId: string;
  order: MaintenanceOrder;
  mode: "all" | "actuals" | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const labels = useMaintenanceLabels();
  const update = useUpdateOrder();
  const { canReadWorkCenters, canReadAssets } = useWorkspacePermission();
  const base = useId();
  const id = (name: string) => `${base}-${name}`;
  const open = mode !== null;
  const [form, setForm] = useState<EditState>(() => editState(order));
  const [error, setError] = useState<string | null>(null);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setForm(editState(order));
      setError(null);
    }
  }
  const set = <K extends keyof EditState>(key: K, value: EditState[K]) =>
    setForm((current) => ({ ...current, [key]: value }));

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    const actuals: UpdateOrderInput = {
      actualStart: fromLocalInput(form.actualStart),
      actualEnd: fromLocalInput(form.actualEnd),
      actualFailureModeId: form.actualFailureModeId,
    };
    const json: UpdateOrderInput =
      mode === "all"
        ? {
            ...actuals,
            impact: form.impact,
            severity: form.severity,
            workCenterId: form.workCenterId,
            extraWorkCenterIds: form.extraWorkCenterIds,
            assetId: form.assetId,
            plannedStart: fromLocalInput(form.plannedStart),
            plannedEnd: fromLocalInput(form.plannedEnd),
            suspectedFailureModeId: form.suspectedFailureModeId,
          }
        : actuals;
    try {
      await update.mutateAsync({ id: order.id, json });
      toast.success(t("maintenance:detail.saved"));
      onClose();
    } catch (caught) {
      setError(errorText(caught, t("maintenance:detail.saveError")));
    }
  };

  const dateField = (name: keyof EditState, label: string) => (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={id(name)}>{label}</Label>
      <Input
        id={id(name)}
        type="datetime-local"
        value={form[name] as string}
        onChange={(event) => set(name, event.target.value as never)}
      />
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogContent className="sm:max-w-xl">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>
              {mode === "actuals"
                ? t("maintenance:detail.editActualsTitle")
                : t("maintenance:detail.editTitle")}
            </DialogTitle>
            <DialogDescription>
              {t("maintenance:detail.editDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            {mode === "all" && (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="min-w-0 space-y-1.5">
                  <Label htmlFor={id("impact")}>
                    {t("maintenance:orderForm.impact")}
                  </Label>
                  <OptionSelect
                    id={id("impact")}
                    value={form.impact}
                    onChange={(value) =>
                      set("impact", (value as OrderImpact | null) ?? "none")
                    }
                    options={ORDER_IMPACTS.map((value) => ({
                      value,
                      label: labels.impact[value],
                    }))}
                  />
                </div>
                <div className="min-w-0 space-y-1.5">
                  <Label htmlFor={id("severity")}>
                    {t("maintenance:detail.severity")}
                  </Label>
                  <OptionSelect
                    id={id("severity")}
                    value={form.severity}
                    onChange={(value) =>
                      value &&
                      set("severity", value as MaintenanceOrder["severity"])
                    }
                    options={ORDER_SEVERITIES.map((value) => ({
                      value,
                      label: labels.severity[value],
                    }))}
                  />
                </div>
                {canReadWorkCenters() && (
                  <div className="min-w-0 space-y-1.5">
                    <Label htmlFor={id("wc")}>
                      {t("maintenance:orderForm.workCenter")}
                    </Label>
                    <WorkCenterOptions
                      id={id("wc")}
                      workspaceId={workspaceId}
                      value={form.workCenterId}
                      onChange={(value) => set("workCenterId", value)}
                    />
                  </div>
                )}
                {canReadAssets() && (
                  <div className="min-w-0 space-y-1.5">
                    <Label htmlFor={id("asset")}>
                      {t("maintenance:orderForm.asset")}
                    </Label>
                    <AssetOptions
                      id={id("asset")}
                      workspaceId={workspaceId}
                      value={form.assetId}
                      onChange={(value) => set("assetId", value)}
                    />
                  </div>
                )}
                <div className="min-w-0 space-y-1.5">
                  <Label htmlFor={id("sfm")}>
                    {t("maintenance:orderForm.suspectedFailureMode")}
                  </Label>
                  <FailureModeOptions
                    id={id("sfm")}
                    workspaceId={workspaceId}
                    value={form.suspectedFailureModeId}
                    onChange={(value) => set("suspectedFailureModeId", value)}
                  />
                </div>
                {dateField(
                  "plannedStart",
                  t("maintenance:detail.plannedStart"),
                )}
                {dateField("plannedEnd", t("maintenance:detail.plannedEnd"))}
                {canReadWorkCenters() && (
                  <ExtraWorkCenters
                    workspaceId={workspaceId}
                    except={form.workCenterId}
                    value={form.extraWorkCenterIds}
                    onChange={(value) => set("extraWorkCenterIds", value)}
                  />
                )}
              </div>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              {dateField("actualStart", t("maintenance:detail.actualStart"))}
              {dateField("actualEnd", t("maintenance:detail.actualEnd"))}
              <div className="min-w-0 space-y-1.5 sm:col-span-2">
                <Label htmlFor={id("afm")}>
                  {t("maintenance:detail.actualFailureMode")}
                </Label>
                <FailureModeOptions
                  id={id("afm")}
                  workspaceId={workspaceId}
                  value={form.actualFailureModeId}
                  onChange={(value) => set("actualFailureModeId", value)}
                />
              </div>
            </div>
            {error && (
              <p role="alert" className="text-destructive-foreground text-sm">
                {error}
              </p>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t("maintenance:common.cancel")}
            </Button>
            <Button type="submit" loading={update.isPending}>
              {t("maintenance:common.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Other work centers the order takes down too, such as a whole cell. */
function ExtraWorkCenters({
  workspaceId,
  except,
  value,
  onChange,
}: {
  workspaceId: string;
  except: string | null;
  value: string[];
  onChange: (value: string[]) => void;
}) {
  const { t } = useTranslation();
  const list = useWorkCenters(workspaceId, { active: "all" });
  return (
    <CheckList
      className="sm:col-span-2"
      legend={t("maintenance:detail.alsoDown")}
      empty={t("maintenance:processes.noWorkCenters")}
      options={(list.data?.items ?? [])
        .filter(
          (item) =>
            item.id !== except && (item.active || value.includes(item.id)),
        )
        .map((item) => ({ value: item.id, label: item.name }))}
      value={value}
      onChange={onChange}
    />
  );
}

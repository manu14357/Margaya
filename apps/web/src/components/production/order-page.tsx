import { Link, useNavigate } from "@tanstack/react-router";
import {
  Ban,
  BookOpenCheck,
  CheckCheck,
  CircleDollarSign,
  ClipboardCheck,
  ClipboardX,
  Copy,
  FileDown,
  FilePen,
  GitBranchPlus,
  History,
  LockKeyhole,
  Package,
  Paperclip,
  Pause,
  Pencil,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  Trash2,
  Waypoints,
  Workflow,
  Zap,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import RecordFavoriteButton from "@/components/app-record/record-favorite-button";
import RecordHistory from "@/components/app-record/record-history";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import Layout from "@/components/common/layout";
import {
  OrderByProductsSection,
  OrderConfigurationSection,
} from "@/components/configurator/order-configurator-sections";
import {
  EmptyState,
  LoadError,
  RecordSection,
  RecordSkeleton,
} from "@/components/maintenance/maintenance-common";
import PageTitle from "@/components/page-title";
import {
  PdfNoteDialog,
  useRecordPdfDownload,
} from "@/components/pdf/download-pdf-button";
import { OrderSkillPasses } from "@/components/people/order-skill-passes";
import { useLabelPrinting } from "@/components/printing/print-label-button";
import { RecordNcrs } from "@/components/quality/record-ncrs";
import { RecordComments } from "@/components/record-page/record-comments";
import { RecordFiles } from "@/components/record-page/record-files";
import {
  type RecordPageAction,
  RecordPageShell,
  RecordPrimaryAction,
} from "@/components/record-page/record-page-shell";
import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
} from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { AppGate } from "@/components/workspace-apps/app-gate";
import type { WorkOrder } from "@/fetchers/production/work-orders";
import { useWorkOrderMutations } from "@/hooks/mutations/production/use-work-order-mutations";
import { useWorkOrder } from "@/hooks/queries/production/use-work-orders";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDateMedium } from "@/lib/format";
import { HttpError } from "@/lib/http-error";
import type { ModuleSearch } from "@/lib/module-search";
import type { PostingProblem } from "@/lib/posting/preflight";
import { toast } from "@/lib/toast";
import { OrderCostSection } from "./order-cost-section";
import { OrderDialogs, type OrderStep, useOrderMove } from "./order-dialogs";
import { OrderExpediteDialog } from "./order-expedite-dialog";
import { OrderOutsideSection } from "./order-extras-section";
import { FinalInspectionNotice } from "./order-final-inspection";
import { OrderFlow } from "./order-flow";
import { useWorkOrderHistory } from "./order-history";
import { OrderMaterialsSection } from "./order-materials-section";
import { OrderOperationsSection } from "./order-operations";
import { OrderOutputSection } from "./order-output-section";
import { OrderPartsSection } from "./order-parts";
import { OrderProperties } from "./order-properties";
import { OrderRecordSection } from "./order-record-section";
import { OrderSaveMethodDialog } from "./order-save-method-dialog";
import { OrderStopsSection } from "./order-stops-section";
import {
  can,
  itemLabel,
  OrderDue,
  OrderFinish,
  PriorityMark,
  useOrderError,
  useOrderProblem,
  WORK_ORDER_RECORD,
} from "./order-ui";
import { QuantityProgress, WorkOrderStatusBadge } from "./status";

const VIEWS = [
  "order",
  "flow",
  "materials",
  "costs",
  "record",
  "files",
  "history",
] as const;
type View = (typeof VIEWS)[number];

type OrderPageProps = {
  workspaceId: string;
  orderId: string;
  search: ModuleSearch;
};

/** One work order: how it is made, what goes in, what it cost, what happened. */
export function OrderPage(props: OrderPageProps) {
  const { t } = useTranslation();
  return (
    <AppGate workspaceId={props.workspaceId} appKey="production">
      <PageTitle title={t("production:title")} />
      <OrderLoader {...props} />
    </AppGate>
  );
}

/** Inside the gate, so nothing is fetched while Production is off. */
function OrderLoader({ workspaceId, orderId, search }: OrderPageProps) {
  const { t } = useTranslation();
  const order = useWorkOrder(workspaceId, orderId);
  const missing =
    order.error instanceof HttpError &&
    (order.error.status === 404 || order.error.status === 403);
  const back = (
    <TopBarBack
      label={t("production:orders.back")}
      link={
        <Link
          to="/dashboard/workspace/$workspaceId/production"
          params={{ workspaceId }}
          search={{ tab: "orders" }}
        />
      }
    />
  );
  if (order.data && !missing) {
    return (
      <OrderView
        key={order.data.id}
        workspaceId={workspaceId}
        order={order.data}
        back={back}
        search={search}
      />
    );
  }
  return (
    <Layout>
      <Layout.TopBar title={t("production:title")} back={back} />
      <Layout.Content>
        {order.isPending ? (
          <RecordSkeleton />
        ) : missing ? (
          <EmptyState
            icon={<ClipboardX aria-hidden />}
            title={t("production:orders.notFoundTitle")}
            description={t("production:orders.notFoundDescription")}
          />
        ) : (
          <LoadError onRetry={() => void order.refetch()} />
        )}
      </Layout.Content>
    </Layout>
  );
}

function OrderView({
  workspaceId,
  order,
  back,
  search,
}: {
  workspaceId: string;
  order: WorkOrder;
  back: ReactNode;
  search: ModuleSearch;
}) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const {
    canReadCosts,
    canUpdateWorkOrders,
    canCreateWorkOrders,
    canInProject,
    canReadItems,
    canUpdateItemMethods,
    canUpdateSchedule,
  } = useWorkspacePermission();
  const apps = useWorkspaceApps(workspaceId);
  const [savingMethod, setSavingMethod] = useState(false);
  const [expediting, setExpediting] = useState(false);
  const history = useWorkOrderHistory();
  const describeProblem = useOrderProblem();
  const explain = useOrderError();
  const move = useOrderMove(workspaceId, order);
  const { copyMethod } = useWorkOrderMutations({
    workspaceId,
    orderId: order.id,
  });
  const traveler = useRecordPdfDownload({
    workspaceId,
    recordType: WORK_ORDER_RECORD,
    recordId: order.id,
    document: "traveler",
  });
  const certificate = useRecordPdfDownload({
    workspaceId,
    recordType: WORK_ORDER_RECORD,
    recordId: order.id,
    document: "certificate",
  });
  const [step, setStep] = useState<OrderStep | null>(null);
  const [travelerNote, setTravelerNote] = useState(false);
  const labelPrinting = useLabelPrinting({
    workspaceId,
    kind: "work_order",
    recordId: order.id,
    fileName: order.number,
  });
  const draft = order.status === "draft";
  const done = order.status === "closed" || order.status === "cancelled";

  const copyAgain = () =>
    copyMethod.mutate(undefined, {
      onSuccess: () => toast.success(t("production:orders.toast.methodCopied")),
      onError: (caught) => toast.error(explain(caught)),
    });

  // What most people do next is the button; the rest is in the menu.
  const primary = draft ? (
    can(order, "release") && (
      <RecordPrimaryAction
        icon={CheckCheck}
        label={t("production:orders.actions.release")}
        loading={move.pending}
        disabled={order.operations.length === 0}
        onClick={() => move.run("release")}
      />
    )
  ) : can(order, "resume") ? (
    <RecordPrimaryAction
      icon={Play}
      label={t("production:orders.actions.resume")}
      loading={move.pending}
      onClick={() => move.run("resume")}
    />
  ) : can(order, "complete") ? (
    <RecordPrimaryAction
      icon={ClipboardCheck}
      label={t("production:orders.actions.complete")}
      onClick={() => setStep("complete")}
    />
  ) : (
    can(order, "close") && (
      <RecordPrimaryAction
        icon={LockKeyhole}
        label={t("production:orders.actions.close")}
        onClick={() => setStep("close")}
      />
    )
  );

  const actions: (RecordPageAction | false)[] = [
    can(order, "update") && {
      id: "edit",
      label: t("production:orders.actions.edit"),
      icon: Pencil,
      onSelect: () => setStep("edit"),
    },
    can(order, "pause") && {
      id: "pause",
      label: t("production:orders.actions.pause"),
      icon: Pause,
      disabled: move.pending,
      onSelect: () => setStep("pause"),
    },
    can(order, "resume") &&
      can(order, "complete") && {
        id: "complete",
        label: t("production:orders.actions.complete"),
        icon: ClipboardCheck,
        onSelect: () => setStep("complete"),
      },
    can(order, "reopen") && {
      id: "reopen",
      label: t("production:orders.actions.reopen"),
      icon: RotateCcw,
      disabled: move.pending,
      onSelect: () => move.run("reopen"),
    },
    order.status !== "cancelled" && {
      id: "traveler",
      label: t("production:orders.traveler.print"),
      icon: FileDown,
      disabled: traveler.busy,
      onSelect: () => void traveler.download(),
    },
    order.status !== "cancelled" && {
      id: "traveler-note",
      label: t("production:orders.traveler.withNote"),
      icon: FilePen,
      disabled: traveler.busy,
      onSelect: () => setTravelerNote(true),
    },
    order.status !== "cancelled" &&
      labelPrinting.action !== null &&
      labelPrinting.action,
    Number(order.completedQuantity) > 0 && {
      id: "certificate",
      label: certificate.label,
      icon: FileDown,
      disabled: certificate.busy,
      onSelect: () => void certificate.download(),
    },
    can(order, "copy_method") &&
      order.newerMethodVersion === null && {
        id: "method",
        label: t("production:orders.actions.copyMethod"),
        icon: RefreshCw,
        disabled: copyMethod.isPending,
        onSelect: copyAgain,
      },
    can(order, "update") &&
      order.priority !== "urgent" &&
      !["completed", "closed", "cancelled"].includes(order.status) &&
      apps.isEnabled("scheduling") &&
      canUpdateSchedule() && {
        id: "expedite",
        label: t("production:orders.expedite.action"),
        icon: Zap,
        onSelect: () => setExpediting(true),
      },
    order.status !== "cancelled" &&
      apps.isEnabled("items") &&
      canReadItems() &&
      canUpdateItemMethods() && {
        id: "save-method",
        label: t("production:orders.saveMethod.action"),
        icon: Save,
        onSelect: () => setSavingMethod(true),
      },
    can(order, "duplicate") &&
      canCreateWorkOrders() &&
      canInProject(order.project.id, "createTasks") && {
        id: "duplicate",
        label: t("production:orders.actions.duplicate"),
        icon: Copy,
        onSelect: () => setStep("duplicate"),
      },
    can(order, "cancel") && {
      id: "cancel",
      label: t("production:orders.actions.cancel"),
      icon: Ban,
      destructive: true,
      onSelect: () => setStep("cancel"),
    },
    can(order, "delete") && {
      id: "delete",
      label: t("production:orders.actions.delete"),
      icon: Trash2,
      destructive: true,
      onSelect: () => setStep("delete"),
    },
  ];

  const tabs: { value: View; label: string; icon: typeof Package }[] = [
    {
      value: "order",
      label: t("production:orders.operations.title"),
      icon: Waypoints,
    },
    {
      value: "flow",
      label: t("production:flow.tab"),
      icon: Workflow,
    },
    {
      value: "materials",
      label: t("production:materials.title"),
      icon: Package,
    },
    ...(canReadCosts()
      ? [
          {
            value: "costs",
            label: t("production:costs.title"),
            icon: CircleDollarSign,
          } as const,
        ]
      : []),
    ...(draft
      ? []
      : [
          {
            value: "record",
            label: t("production:orders.views.record"),
            icon: BookOpenCheck,
          } as const,
        ]),
    {
      value: "files",
      label: t("production:orders.views.files"),
      icon: Paperclip,
    },
    {
      value: "history",
      label: t("production:orders.views.history"),
      icon: History,
    },
  ];
  const view =
    tabs.find((one) => one.value === search.view)?.value ?? ("order" as const);

  return (
    <>
      <RecordPageShell
        title={`${itemLabel(order.item)} ${order.item.name}`}
        number={order.number}
        place={t("production:title")}
        back={back}
        status={<WorkOrderStatusBadge status={order.status} />}
        meta={
          <>
            <span>
              {t("production:orders.createdBy", {
                name: order.createdBy?.name ?? t("production:orders.someone"),
                date: formatDateMedium(order.createdAt, i18n.language),
              })}
            </span>
            {!done && <OrderDue dueDate={order.dueDate} late={order.late} />}
            <OrderFinish order={order} />
            {!done && <PriorityMark priority={order.priority} />}
            {!draft && (
              <QuantityProgress
                className="w-40"
                good={order.completedQuantity}
                scrapped={order.scrappedQuantity}
                target={order.quantity}
                unit={order.item.unit}
              />
            )}
          </>
        }
        primaryAction={
          <>
            <RecordFavoriteButton
              workspaceId={workspaceId}
              recordType={WORK_ORDER_RECORD}
              recordId={order.id}
              name={`${order.number} ${order.item.name}`}
              path={`production/orders/${order.id}`}
            />
            {primary}
          </>
        }
        moreActions={actions.filter((action) => action !== false)}
        banner={
          !draft || order.newerMethodVersion === null ? (
            <FinalInspectionNotice workspaceId={workspaceId} order={order} />
          ) : (
            <Alert variant="info">
              <GitBranchPlus aria-hidden />
              <AlertTitle>{t("production:orders.newMethod.title")}</AlertTitle>
              <AlertDescription>
                {t("production:orders.newMethod.description", {
                  version: order.newerMethodVersion,
                })}
              </AlertDescription>
              {can(order, "copy_method") && (
                <AlertAction>
                  <Button
                    variant="outline"
                    size="xs"
                    loading={copyMethod.isPending}
                    onClick={copyAgain}
                  >
                    {t("production:orders.actions.copyMethod")}
                  </Button>
                </AlertAction>
              )}
            </Alert>
          )
        }
        tabs={tabs}
        tab={view}
        onTabChange={(next) =>
          void navigate({
            to: "/dashboard/workspace/$workspaceId/production/orders/$orderId",
            params: { workspaceId, orderId: order.id },
            search: next === "order" ? {} : { view: next },
            replace: true,
          })
        }
        properties={<OrderProperties workspaceId={workspaceId} order={order} />}
      >
        {view === "order" && (
          <div className="flex min-w-0 flex-col gap-8">
            <OrderOperationsSection workspaceId={workspaceId} order={order} />
            <OrderConfigurationSection
              workspaceId={workspaceId}
              order={order}
            />
            <OrderSkillPasses workspaceId={workspaceId} order={order} />
            <OrderPartsSection workspaceId={workspaceId} order={order} />
            <OrderOutsideSection workspaceId={workspaceId} order={order} />
            <OrderStopsSection workspaceId={workspaceId} orderId={order.id} />
            {order.notes && (
              <RecordSection
                id="order-notes-heading"
                title={t("production:orders.fields.notes")}
              >
                <p className="whitespace-pre-line break-words text-sm">
                  {order.notes}
                </p>
              </RecordSection>
            )}
          </div>
        )}
        {view === "flow" && (
          <OrderFlow workspaceId={workspaceId} order={order} />
        )}
        {view === "materials" && (
          <div className="flex min-w-0 flex-col gap-8">
            <OrderMaterialsSection workspaceId={workspaceId} order={order} />
            <OrderOutputSection
              workspaceId={workspaceId}
              order={order}
              workCenterId={order.operations.at(-1)?.workCenter?.id}
            />
            <OrderByProductsSection workspaceId={workspaceId} order={order} />
          </div>
        )}
        {view === "costs" && (
          <OrderCostSection workspaceId={workspaceId} order={order} />
        )}
        {view === "record" && (
          <OrderRecordSection workspaceId={workspaceId} order={order} />
        )}
        {view === "files" && (
          <RecordFiles
            workspaceId={workspaceId}
            recordType={WORK_ORDER_RECORD}
            recordId={order.id}
            canEdit={canUpdateWorkOrders()}
          />
        )}
        {view === "history" && (
          <div className="flex min-w-0 flex-col gap-8">
            <RecordNcrs
              workspaceId={workspaceId}
              recordType="work_order"
              recordId={order.id}
            />
            <RecordComments
              workspaceId={workspaceId}
              recordType={WORK_ORDER_RECORD}
              recordId={order.id}
            />
            <RecordHistory
              workspaceId={workspaceId}
              recordType={WORK_ORDER_RECORD}
              recordId={order.id}
              {...history}
              describeWarning={(code, values) =>
                describeProblem({
                  code,
                  severity: "warn",
                  message: code,
                  values: values as PostingProblem["values"],
                })
              }
            />
          </div>
        )}
      </RecordPageShell>
      {labelPrinting.dialog}
      {travelerNote && (
        <PdfNoteDialog pdf={traveler} onClose={() => setTravelerNote(false)} />
      )}
      <OrderDialogs
        workspaceId={workspaceId}
        order={order}
        move={move}
        step={step}
        onStepChange={setStep}
      />
      <OrderExpediteDialog
        workspaceId={workspaceId}
        order={order}
        open={expediting}
        onOpenChange={setExpediting}
      />
      <OrderSaveMethodDialog
        workspaceId={workspaceId}
        order={order}
        open={savingMethod}
        onOpenChange={setSavingMethod}
      />
    </>
  );
}

import { Link, useNavigate } from "@tanstack/react-router";
import {
  Ban,
  CheckCheck,
  ClipboardX,
  Copy,
  FileDown,
  History,
  LayoutList,
  Link2,
  Lock,
  Mail,
  Paperclip,
  Pencil,
  ReceiptText,
  RotateCcw,
  Trash2,
  Truck,
  Undo2,
} from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { PreflightDialog } from "@/components/app-record/preflight-dialog";
import RecordFavoriteButton from "@/components/app-record/record-favorite-button";
import RecordHistory from "@/components/app-record/record-history";
import RecordTasksPanel from "@/components/app-record/record-tasks-panel";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import Layout from "@/components/common/layout";
import { SalesOrderConfiguredLines } from "@/components/configurator/sales-order-configured-lines";
import { CustomerFiles } from "@/components/customers/customer-files";
import { useAskedSave } from "@/components/customers/customer-ui";
import { submissionKey } from "@/components/inventory/count-errors";
import {
  EmptyState,
  LoadError,
  MetaLine,
  RecordSection,
  RecordSkeleton,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import PageTitle from "@/components/page-title";
import { ConfirmStep } from "@/components/purchasing/quote-ui";
import { RecordNcrs } from "@/components/quality/record-ncrs";
import { RecordComments } from "@/components/record-page/record-comments";
import {
  type RecordPageAction,
  RecordPageShell,
  RecordPrimaryAction,
} from "@/components/record-page/record-page-shell";
import { Button } from "@/components/ui/button";
import { AppGate } from "@/components/workspace-apps/app-gate";
import {
  downloadPackingSlip,
  downloadSalesOrderPdf,
  type SalesOrder,
} from "@/fetchers/sales/orders";
import {
  SALES_ORDER_RECORD,
  useSalesOrderMutations,
} from "@/hooks/mutations/sales/use-sales-order-mutations";
import { useInvoices } from "@/hooks/queries/sales/use-invoices";
import { useSalesOrder } from "@/hooks/queries/sales/use-sales-orders";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDateMedium } from "@/lib/format";
import { HttpError } from "@/lib/http-error";
import type { ModuleSearch } from "@/lib/module-search";
import { saveFile } from "@/lib/save-file";
import { toast } from "@/lib/toast";
import { InvoiceCreateDialog } from "./invoice-create-dialog";
import { InvoiceDay, InvoiceLink } from "./invoice-ui";
import { SalesMoney } from "./money";
import { SalesOrderBanner } from "./order-banner";
import { SalesOrderCancelDialog } from "./order-cancel-dialog";
import { SalesOrderConfirmDialog } from "./order-confirm-dialog";
import { SalesOrderDropShipSection } from "./order-drop-ship";
import { SalesOrderEditDialog } from "./order-edit-dialog";
import { SalesOrderEmailDialog } from "./order-email-dialog";
import { SalesOrderLinesSection } from "./order-lines";
import { SalesOrderLinkDialog } from "./order-link-dialog";
import { SalesOrderProperties } from "./order-properties";
import { SalesOrderShipDialog } from "./order-ship-dialog";
import { SalesOrderShipments } from "./order-shipments";
import {
  can,
  PromisedDay,
  useSalesOrderError,
  useSalesOrderHistory,
  useSalesOrderProblem,
} from "./order-ui";
import { InvoiceStatusBadge, SalesOrderStatusBadge } from "./status";

const VIEWS = ["order", "shipments", "files", "history"] as const;
type View = (typeof VIEWS)[number];
type Step =
  | "edit"
  | "confirm"
  | "withdraw"
  | "ship"
  | "invoice"
  | "email"
  | "links"
  | "close"
  | "cancel"
  | "reopen"
  | "delete";

const PAGE = "/dashboard/workspace/$workspaceId/sales/orders/$orderId" as const;

type SalesOrderPageProps = {
  workspaceId: string;
  orderId: string;
  search: ModuleSearch;
};

/** One sales order: its lines, what left, its papers, files and history. */
export function SalesOrderPage(props: SalesOrderPageProps) {
  const { t } = useTranslation();
  return (
    <AppGate workspaceId={props.workspaceId} appKey="sales">
      <PageTitle title={t("sales:tabs.orders")} />
      <OrderLoader {...props} />
    </AppGate>
  );
}

/** Inside the gate, so nothing is fetched while the module is off. */
function OrderLoader({ workspaceId, orderId, search }: SalesOrderPageProps) {
  const { t } = useTranslation();
  const order = useSalesOrder(workspaceId, orderId);
  const missing =
    order.error instanceof HttpError &&
    (order.error.status === 404 || order.error.status === 403);
  const back = (
    <TopBarBack
      label={t("sales:orders.back")}
      link={
        <Link
          to="/dashboard/workspace/$workspaceId/sales"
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
      <Layout.TopBar title={t("sales:title")} back={back} />
      <Layout.Content>
        {order.isPending ? (
          <RecordSkeleton />
        ) : missing ? (
          <EmptyState
            icon={<ClipboardX aria-hidden />}
            title={t("sales:orders.notFoundTitle")}
            description={t("sales:orders.notFoundDescription")}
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
  order: SalesOrder;
  back: ReactNode;
  search: ModuleSearch;
}) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const permissions = useWorkspacePermission();
  const apps = useWorkspaceApps(workspaceId);
  const mutations = useSalesOrderMutations(workspaceId, order.id);
  const describe = useSalesOrderProblem();
  const explain = useSalesOrderError();
  const history = useSalesOrderHistory();
  const [step, setStep] = useState<Step | null>(null);
  const [downloading, setDownloading] = useState(false);
  // One key until a copy was made: a double click copies once.
  const copyKey = useRef(submissionKey());
  const failed = (caught: unknown) => toast.error(explain(caught));
  const asked = useAskedSave<unknown>(failed);

  const view: View = VIEWS.find((value) => value === search.view) ?? "order";
  const mayUpdate = permissions.canUpdateSalesOrders();
  const done = order.status === "closed" || order.status === "cancelled";
  const dialog = (name: Step) => ({
    open: step === name,
    onOpenChange: (open: boolean) => setStep(open ? name : null),
  });

  const download = async (
    read: () => Promise<{ blob: Blob; fileName: string }>,
  ) => {
    if (downloading) return;
    setDownloading(true);
    const pending = toast.loading(t("sales:orders.toast.pdf"));
    try {
      const file = await read();
      saveFile(file.blob, file.fileName);
    } catch (caught) {
      failed(caught);
    } finally {
      toast.dismiss(pending);
      setDownloading(false);
    }
  };
  const ref = { workspaceId, orderId: order.id };
  const copy = () =>
    mutations.duplicate.mutate(copyKey.current, {
      onSuccess: (created) => {
        copyKey.current = submissionKey();
        toast.success(
          t("sales:orders.toast.created", { number: created.number }),
        );
        void navigate({
          to: PAGE,
          params: { workspaceId, orderId: created.id },
        });
      },
      onError: failed,
    });
  const close = () => {
    setStep(null);
    void asked.save(async (acknowledgedWarnings) => {
      await mutations.close.mutateAsync(acknowledgedWarnings);
      toast.success(t("sales:orders.toast.closed"));
    });
  };

  const draft = order.status === "draft";
  const empty = order.lines.length === 0;
  const waiting = order.lines.filter((line) => !line.shipped);
  const late = waiting.some((line) => line.late);
  // The first day something still to ship is promised for.
  const dueDate =
    waiting
      .map((line) => line.dueDate)
      .filter((day): day is string => day !== null)
      .sort()[0] ?? null;
  const shipped = order.shipments.filter(
    (entry) => entry.status === "posted",
  ).length;
  // With Inventory on, shipping moves stock, which needs stock:move too.
  const mayShip =
    can(order, "ship") &&
    (!apps.isEnabled("inventory") || permissions.canMoveStock());
  // The confirmation carries the prices.
  const canEmail = can(order, "send") && !order.pricesHidden;

  const primaryStep = can(order, "confirm")
    ? ("confirm" as const)
    : mayShip
      ? ("ship" as const)
      : can(order, "invoice")
        ? ("invoice" as const)
        : null;
  const steps = {
    confirm: {
      icon: CheckCheck,
      label: t("sales:orders.actions.confirm"),
      disabled: empty,
    },
    ship: { icon: Truck, label: t("sales:orders.actions.ship") },
    invoice: { icon: ReceiptText, label: t("sales:orders.actions.invoice") },
  };

  const actions: (RecordPageAction | false)[] = [
    (can(order, "edit") || can(order, "set_dates")) && {
      id: "edit",
      label: t("sales:orders.actions.edit"),
      icon: Pencil,
      onSelect: () => setStep("edit"),
    },
    can(order, "invoice") &&
      primaryStep !== "invoice" && {
        id: "invoice",
        label: steps.invoice.label,
        icon: steps.invoice.icon,
        onSelect: () => setStep("invoice"),
      },
    canEmail && {
      id: "email",
      label: order.emailedAt
        ? t("sales:orders.actions.emailAgain")
        : t("sales:orders.actions.email"),
      icon: Mail,
      onSelect: () => setStep("email"),
    },
    can(order, "share") && {
      id: "links",
      label: t("sales:orders.actions.links"),
      icon: Link2,
      onSelect: () => setStep("links"),
    },
    {
      id: "pdf",
      label: draft
        ? t("sales:orders.actions.pdfDraft")
        : t("sales:orders.actions.pdf"),
      icon: FileDown,
      disabled: downloading,
      onSelect: () =>
        void download(() => downloadSalesOrderPdf(ref, i18n.language)),
    },
    permissions.canCreateSalesOrders() && {
      id: "copy",
      label: t("sales:orders.actions.copy"),
      icon: Copy,
      disabled: mutations.duplicate.isPending,
      onSelect: copy,
    },
    can(order, "withdraw") && {
      id: "withdraw",
      label: t("sales:orders.actions.withdraw"),
      icon: Undo2,
      onSelect: () => setStep("withdraw"),
    },
    can(order, "reopen") && {
      id: "reopen",
      label: t("sales:orders.actions.reopen"),
      icon: RotateCcw,
      onSelect: () => setStep("reopen"),
    },
    can(order, "close") && {
      id: "close",
      label: t("sales:orders.actions.close"),
      icon: Lock,
      onSelect: () => setStep("close"),
    },
    can(order, "cancel") && {
      id: "cancel",
      label: t("sales:orders.actions.cancel"),
      icon: Ban,
      destructive: true,
      onSelect: () => setStep("cancel"),
    },
    can(order, "delete") && {
      id: "delete",
      label: t("sales:orders.actions.delete"),
      icon: Trash2,
      destructive: true,
      onSelect: () => setStep("delete"),
    },
  ];
  const primary = primaryStep && (
    <RecordPrimaryAction
      {...steps[primaryStep]}
      onClick={() => setStep(primaryStep)}
    />
  );
  const shipButton = mayShip && (
    <Button size="sm" onClick={() => setStep("ship")}>
      <Truck aria-hidden />
      {t("sales:orders.actions.ship")}
    </Button>
  );
  const note = (id: string, title: string, text: string | null) =>
    text && (
      <RecordSection id={id} title={title}>
        <p className="whitespace-pre-line break-words text-sm">{text}</p>
      </RecordSection>
    );

  return (
    <>
      <RecordPageShell
        title={order.customer.name}
        number={order.number}
        place={t("sales:title")}
        back={back}
        status={<SalesOrderStatusBadge status={order.status} />}
        meta={
          <>
            <span>
              {t("sales:orders.createdBy", {
                name: order.createdBy?.name ?? t("sales:orders.someone"),
                date: formatDateMedium(order.createdAt, i18n.language),
              })}
            </span>
            {!done && <PromisedDay date={dueDate} late={late} />}
          </>
        }
        primaryAction={
          <>
            <RecordFavoriteButton
              workspaceId={workspaceId}
              recordType={SALES_ORDER_RECORD}
              recordId={order.id}
              name={`${order.number} ${order.customer.name}`}
              path={`sales/orders/${order.id}`}
            />
            {primary}
          </>
        }
        moreActions={actions.filter((action) => action !== false)}
        banner={<SalesOrderBanner workspaceId={workspaceId} order={order} />}
        tabs={[
          {
            value: "order",
            label: t("sales:orders.views.order"),
            icon: LayoutList,
          },
          {
            value: "shipments",
            label: t("sales:orders.views.shipments"),
            icon: Truck,
            badge:
              shipped > 0 ? (
                <span className="text-muted-foreground text-xs tabular-nums">
                  {shipped}
                </span>
              ) : undefined,
          },
          {
            value: "files",
            label: t("sales:orders.views.files"),
            icon: Paperclip,
          },
          {
            value: "history",
            label: t("sales:orders.views.history"),
            icon: History,
          },
        ]}
        tab={view}
        onTabChange={(next) =>
          void navigate({
            to: PAGE,
            params: { workspaceId, orderId: order.id },
            search: next === "order" ? {} : { view: next },
            replace: true,
          })
        }
        properties={
          <SalesOrderProperties workspaceId={workspaceId} order={order} />
        }
      >
        {view === "order" && (
          <div className="flex min-w-0 flex-col gap-8">
            <SalesOrderLinesSection
              workspaceId={workspaceId}
              order={order}
              mutations={mutations}
            />
            <SalesOrderConfiguredLines
              workspaceId={workspaceId}
              order={order}
            />
            <SalesOrderDropShipSection
              workspaceId={workspaceId}
              order={order}
            />
            <OrderInvoices workspaceId={workspaceId} orderId={order.id} />
            {note(
              "sales-order-terms-heading",
              t("sales:orders.fields.terms"),
              order.terms,
            )}
            {note(
              "sales-order-notes-heading",
              t("sales:orders.fields.customerNotes"),
              order.customerNotes,
            )}
            {note(
              "sales-order-internal-heading",
              t("sales:orders.fields.internalNotes"),
              order.internalNotes,
            )}
            <RecordNcrs
              workspaceId={workspaceId}
              recordType="sales_order"
              recordId={order.id}
            />
            <RecordTasksPanel
              workspaceId={workspaceId}
              recordType={SALES_ORDER_RECORD}
              recordId={order.id}
              canEdit={mayUpdate}
              closed={done}
              defaultTaskTitle={order.number}
            />
          </div>
        )}
        {view === "shipments" && (
          <SalesOrderShipments
            workspaceId={workspaceId}
            order={order}
            takeBack={mutations.takeBack}
            downloading={downloading}
            onSlip={(documentId) =>
              void download(() =>
                downloadPackingSlip(ref, documentId, i18n.language),
              )
            }
            action={shipButton || undefined}
          />
        )}
        {view === "files" && (
          <CustomerFiles
            workspaceId={workspaceId}
            customerId={order.customer.id}
            recordType={SALES_ORDER_RECORD}
            recordId={order.id}
            canEdit={mayUpdate}
          />
        )}
        {view === "history" && (
          <div className="flex min-w-0 flex-col gap-8">
            <RecordComments
              workspaceId={workspaceId}
              recordType={SALES_ORDER_RECORD}
              recordId={order.id}
            />
            <RecordHistory
              workspaceId={workspaceId}
              recordType={SALES_ORDER_RECORD}
              recordId={order.id}
              {...history}
            />
          </div>
        )}
      </RecordPageShell>

      <SalesOrderEditDialog
        workspaceId={workspaceId}
        order={order}
        update={mutations.update}
        {...dialog("edit")}
      />
      <SalesOrderConfirmDialog
        workspaceId={workspaceId}
        order={order}
        confirm={mutations.confirm}
        {...dialog("confirm")}
      />
      <SalesOrderShipDialog
        workspaceId={workspaceId}
        order={order}
        ship={mutations.ship}
        {...dialog("ship")}
      />
      <SalesOrderEmailDialog
        workspaceId={workspaceId}
        order={order}
        email={mutations.email}
        {...dialog("email")}
      />
      <SalesOrderLinkDialog
        workspaceId={workspaceId}
        orderId={order.id}
        canShowPrices={!order.pricesHidden}
        {...dialog("links")}
      />
      {permissions.canCreateSalesInvoices() && (
        <InvoiceCreateDialog
          workspaceId={workspaceId}
          orderId={order.id}
          {...dialog("invoice")}
          onCreated={({ id }) =>
            void navigate({
              to: "/dashboard/workspace/$workspaceId/sales/invoices/$invoiceId",
              params: { workspaceId, invoiceId: id },
            })
          }
        />
      )}
      <ConfirmStep
        {...dialog("withdraw")}
        title={t("sales:orders.withdraw.title")}
        description={t("sales:orders.withdraw.description")}
        action={t("sales:orders.actions.withdraw")}
        pending={mutations.withdraw.isPending}
        onConfirm={() =>
          mutations.withdraw.mutate(undefined, {
            onSuccess: () => toast.success(t("sales:orders.toast.withdrawn")),
            onError: failed,
            onSettled: () => setStep(null),
          })
        }
      />
      <ConfirmStep
        {...dialog("close")}
        title={t("sales:orders.close.title", { number: order.number })}
        description={t("sales:orders.close.description")}
        action={t("sales:orders.actions.close")}
        pending={mutations.close.isPending}
        onConfirm={close}
      />
      <ConfirmStep
        {...dialog("reopen")}
        title={t("sales:orders.reopen.title", { number: order.number })}
        description={t("sales:orders.reopen.description")}
        action={t("sales:orders.actions.reopen")}
        pending={mutations.reopen.isPending}
        onConfirm={() =>
          mutations.reopen.mutate(undefined, {
            onSuccess: () => toast.success(t("sales:orders.toast.reopened")),
            onError: failed,
            onSettled: () => setStep(null),
          })
        }
      />
      <SalesOrderCancelDialog
        {...dialog("cancel")}
        workspaceId={workspaceId}
        order={order}
        pending={mutations.cancel.isPending}
        onSubmit={async ({ reason, cancelWork }) => {
          setStep(null);
          // Work left open, and what the picked work orders ask, come first.
          await asked.save(async (acknowledgedWarnings) => {
            await mutations.cancel.mutateAsync({
              reason,
              acknowledgedWarnings,
              ...(cancelWork.length > 0 ? { cancelWork } : {}),
            });
            toast.success(
              cancelWork.length > 0
                ? t("sales:orders.toast.cancelledWithWork", {
                    count: cancelWork.length,
                  })
                : t("sales:orders.toast.cancelled"),
            );
          });
        }}
      />
      <ConfirmStep
        {...dialog("delete")}
        destructive
        title={t("sales:orders.delete.title", { number: order.number })}
        description={t("sales:orders.delete.description")}
        action={t("sales:orders.actions.delete")}
        pending={mutations.remove.isPending}
        onConfirm={() =>
          mutations.remove.mutate(undefined, {
            onSuccess: () => {
              toast.success(
                t("sales:orders.toast.deleted", { number: order.number }),
              );
              void navigate({
                to: "/dashboard/workspace/$workspaceId/sales",
                params: { workspaceId },
                search: { tab: "orders" },
              });
            },
            onError: failed,
          })
        }
      />
      <PreflightDialog {...asked.dialogProps} describe={describe} />
    </>
  );
}

/** The order's invoices; nothing until there is one this person may see. */
function OrderInvoices({
  workspaceId,
  orderId,
}: {
  workspaceId: string;
  orderId: string;
}) {
  const { canReadSalesInvoices } = useWorkspacePermission();
  return canReadSalesInvoices() ? (
    <InvoiceList workspaceId={workspaceId} orderId={orderId} />
  ) : null;
}

function InvoiceList({
  workspaceId,
  orderId,
}: {
  workspaceId: string;
  orderId: string;
}) {
  const { t } = useTranslation();
  const { data } = useInvoices(workspaceId, { orderId });
  if (!data || data.invoices.length === 0) return null;
  return (
    <RecordSection
      id="sales-order-invoices-heading"
      title={t("sales:tabs.invoices")}
    >
      <SectionList>
        {data.invoices.map((invoice) => (
          <li
            key={invoice.id}
            className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2.5"
          >
            <InvoiceLink
              workspaceId={workspaceId}
              invoiceId={invoice.id}
              number={invoice.number}
              className="font-medium font-mono text-sm"
            />
            <MetaLine
              parts={[
                invoice.kind === "credit_note" &&
                  t("sales:invoices.creditNote"),
                <InvoiceDay key="day" invoice={invoice} />,
              ]}
            />
            <span className="ms-auto flex items-center gap-2">
              <SalesMoney
                value={invoice.total}
                currency={invoice.currency}
                className="font-medium text-sm"
              />
              <InvoiceStatusBadge status={invoice.status} />
            </span>
          </li>
        ))}
      </SectionList>
    </RecordSection>
  );
}

import { Link, useNavigate } from "@tanstack/react-router";
import {
  Ban,
  CheckCheck,
  ClipboardX,
  Copy,
  FileDown,
  GitBranchPlus,
  History,
  LayoutList,
  Link2,
  LockKeyhole,
  Mail,
  PackageCheck,
  PackageOpen,
  PackageX,
  Paperclip,
  Pencil,
  PencilLine,
  ReceiptText,
  RotateCcw,
  Tags,
  Trash2,
  Truck,
  Undo2,
} from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import RecordFavoriteButton from "@/components/app-record/record-favorite-button";
import RecordHistory from "@/components/app-record/record-history";
import RecordTasksPanel from "@/components/app-record/record-tasks-panel";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import Layout from "@/components/common/layout";
import { submissionKey } from "@/components/inventory/count-errors";
import {
  EmptyState,
  LoadError,
  RecordSection,
  RecordSkeleton,
} from "@/components/maintenance/maintenance-common";
import PageTitle from "@/components/page-title";
import { RecordNcrs } from "@/components/quality/record-ncrs";
import { RecordComments } from "@/components/record-page/record-comments";
import { RecordFiles } from "@/components/record-page/record-files";
import {
  type RecordPageAction,
  RecordPageShell,
  RecordPrimaryAction,
} from "@/components/record-page/record-page-shell";
import { Button } from "@/components/ui/button";
import { AppGate } from "@/components/workspace-apps/app-gate";
import { downloadOrderPdf, type Order } from "@/fetchers/purchasing/orders";
import { useOrderMutations } from "@/hooks/mutations/purchasing/use-order-mutations";
import {
  useOrder,
  useOrderPriceChanges,
} from "@/hooks/queries/purchasing/use-orders";
import { usePurchaseOrderDropShips } from "@/hooks/queries/use-drop-ships";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDateMedium } from "@/lib/format";
import { HttpError } from "@/lib/http-error";
import type { ModuleSearch } from "@/lib/module-search";
import { saveFile } from "@/lib/save-file";
import { toast } from "@/lib/toast";
import { BillCreateDialog } from "./bills/bill-create-dialog";
import { OrderBanner } from "./order-banner";
import { OrderDialogs, type OrderStep } from "./order-dialogs";
import { PurchaseOrderDropShipSection } from "./order-drop-ship";
import { useOrderHistory } from "./order-history";
import { OrderLinesSection } from "./order-lines";
import { OrderProperties } from "./order-properties";
import { OrderReceipts, OrderRevisions } from "./order-records";
import {
  can,
  DueDay,
  ORDER_RECORD,
  OrderStatusBadge,
  useOrderError,
} from "./order-ui";
import { PriceChangesDialog } from "./price-changes-dialog";
import { ReturnLinesDialog } from "./return-dialogs";

const VIEWS = ["order", "receipts", "revisions", "files", "history"] as const;
type View = (typeof VIEWS)[number];

/** One purchase order: lines and totals, receipts, revisions, history. */
export function OrderPage({
  workspaceId,
  orderId,
  search,
}: {
  workspaceId: string;
  orderId: string;
  search: ModuleSearch;
}) {
  const { t } = useTranslation();
  return (
    <AppGate workspaceId={workspaceId} appKey="purchasing">
      <PageTitle title={t("purchasing:title")} />
      <OrderLoader
        workspaceId={workspaceId}
        orderId={orderId}
        search={search}
      />
    </AppGate>
  );
}

/** Inside the gate, so nothing is fetched while Purchasing is off. */
function OrderLoader({
  workspaceId,
  orderId,
  search,
}: {
  workspaceId: string;
  orderId: string;
  search: ModuleSearch;
}) {
  const { t } = useTranslation();
  const order = useOrder(workspaceId, orderId);
  const missing =
    order.error instanceof HttpError &&
    (order.error.status === 404 || order.error.status === 403);
  const back = (
    <TopBarBack
      label={t("purchasing:orders.back")}
      link={
        <Link
          to="/dashboard/workspace/$workspaceId/purchasing"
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
      <Layout.TopBar title={t("purchasing:title")} back={back} />
      <Layout.Content>
        {order.isPending ? (
          <RecordSkeleton />
        ) : missing ? (
          <EmptyState
            icon={<ClipboardX aria-hidden />}
            title={t("purchasing:orders.notFoundTitle")}
            description={t("purchasing:orders.notFoundDescription")}
          />
        ) : (
          <LoadError onRetry={() => void order.refetch()} />
        )}
      </Layout.Content>
    </Layout>
  );
}

/** The first day something still to come is due. */
export function nextDue(order: Pick<Order, "lines">) {
  let next: { dueDate: string; late: boolean } | null = null;
  for (const line of order.lines) {
    if (line.complete || !line.dueDate) continue;
    if (!next || line.dueDate < next.dueDate) {
      next = { dueDate: line.dueDate, late: line.late };
    }
  }
  return next;
}

function OrderView({
  workspaceId,
  order,
  back,
  search,
}: {
  workspaceId: string;
  order: Order;
  back: ReactNode;
  search: ModuleSearch;
}) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const permissions = useWorkspacePermission();
  const mutations = useOrderMutations(workspaceId, order.id);
  const explain = useOrderError();
  const history = useOrderHistory();
  const [step, setStep] = useState<OrderStep | null>(null);
  // Drop-ship lines are received with "Record drop shipment" instead.
  const dropShips = usePurchaseOrderDropShips(workspaceId, order.id).data;
  const [dropShipOpen, setDropShipOpen] = useState(false);
  const dropShipLineIds = new Set(
    dropShips?.lines.map((entry) => entry.lineId) ?? [],
  );
  const onlyDropShip =
    dropShipLineIds.size > 0 &&
    order.lines.every(
      (line) =>
        dropShipLineIds.has(line.id) ||
        line.shortClosedAt ||
        Number(line.outstandingQuantity) <= 0,
    );
  const [returnOpen, setReturnOpen] = useState(false);
  const [billOpen, setBillOpen] = useState(false);
  const [pricesOpen, setPricesOpen] = useState(false);
  const [pricesError, setPricesError] = useState<string | null>(null);
  const priceChanges = useOrderPriceChanges(workspaceId, order.id, pricesOpen);
  const [downloading, setDownloading] = useState(false);
  // One key until a copy was made: a double click copies once.
  const copyKey = useRef(submissionKey());

  const mayUpdate = permissions.canUpdatePurchaseOrders();
  const released = order.revision > 0;
  const done = order.status === "closed" || order.status === "cancelled";
  const view: View = VIEWS.find((value) => value === search.view) ?? "order";
  const failed = (caught: unknown) => toast.error(explain(caught));

  const download = async (revision?: "current" | number) => {
    if (downloading) return;
    setDownloading(true);
    const pending = toast.loading(t("purchasing:orders.toast.pdf"));
    try {
      const file = await downloadOrderPdf(
        { workspaceId, orderId: order.id },
        { locale: i18n.language, ...(revision ? { revision } : {}) },
      );
      saveFile(file.blob, file.fileName);
    } catch (caught) {
      failed(caught);
    } finally {
      toast.dismiss(pending);
      setDownloading(false);
    }
  };
  const copy = () =>
    mutations.duplicate.mutate(copyKey.current, {
      onSuccess: (created) => {
        copyKey.current = submissionKey();
        toast.success(
          t("purchasing:orders.toast.created", { number: created.number }),
        );
        void navigate({
          to: "/dashboard/workspace/$workspaceId/purchasing/orders/$orderId",
          params: { workspaceId, orderId: created.id },
        });
      },
      onError: failed,
    });
  const savePrices = () => {
    setPricesError(null);
    setPricesOpen(true);
  };
  const applyPrices = () =>
    mutations.savePrices.mutate(undefined, {
      onSuccess: ({ saved }) => {
        setPricesOpen(false);
        toast.success(
          t("purchasing:orders.toast.pricesSaved", { count: saved }),
        );
      },
      onError: (caught) => setPricesError(explain(caught)),
    });

  // With Inventory on the receipt moves stock, which also needs stock:move.
  const canReceive =
    can(order, "receive") && (!order.inventoryOn || permissions.canMoveStock());
  const canSend = can(order, "send");
  // A released order nobody sent yet: that comes next, beside receiving.
  const sendFirst = canSend && !order.sentAt && order.status === "released";
  const actions: (RecordPageAction | false)[] = [
    mayUpdate && {
      id: "edit",
      label: t("purchasing:orders.actions.edit"),
      icon: Pencil,
      onSelect: () => setStep("edit"),
    },
    canSend &&
      !sendFirst && {
        id: "send",
        label: order.sentAt
          ? t("purchasing:orders.actions.sendAgain")
          : t("purchasing:orders.actions.send"),
        icon: Mail,
        onSelect: () => setStep("email"),
      },
    can(order, "confirm") && {
      id: "confirm",
      label: t("purchasing:orders.actions.confirm"),
      icon: CheckCheck,
      onSelect: () => setStep("confirm"),
    },
    released &&
      !done &&
      permissions.canReleasePurchaseOrders() && {
        id: "links",
        label: t("purchasing:orders.actions.links"),
        icon: Link2,
        onSelect: () => setStep("links"),
      },
    can(order, "amend") && {
      id: "amend",
      label: t("purchasing:orders.actions.change"),
      icon: PencilLine,
      onSelect: () => setStep("amend"),
    },
    released && {
      id: "pdf",
      label: t("purchasing:orders.actions.pdf"),
      icon: FileDown,
      disabled: downloading,
      onSelect: () => void download(),
    },
    (!released || order.amending) && {
      id: "pdf-draft",
      label: t("purchasing:orders.actions.pdfDraft"),
      icon: FileDown,
      disabled: downloading,
      onSelect: () => void download("current"),
    },
    released &&
      !order.amending &&
      mayUpdate &&
      permissions.canUpdateSuppliers() &&
      order.lines.some((line) => line.item) && {
        id: "save-prices",
        label: t("purchasing:orders.actions.savePrices"),
        icon: Tags,
        disabled: mutations.savePrices.isPending,
        onSelect: savePrices,
      },
    mayUpdate &&
      order.receipts.some(
        (receipt) => receipt.status === "posted" && receipt.siteName,
      ) && {
        id: "return",
        label: t("purchasing:returns.newTitle"),
        icon: PackageX,
        onSelect: () => setReturnOpen(true),
      },
    // A bill for what came in, straight from the order.
    permissions.canCreateSupplierBills() &&
      order.receipts.some((receipt) => receipt.status === "posted") && {
        id: "bill",
        label: t("purchasing:orders.actions.createBill"),
        icon: ReceiptText,
        onSelect: () => setBillOpen(true),
      },
    permissions.canCreatePurchaseOrders() && {
      id: "copy",
      label: t("purchasing:orders.actions.copy"),
      icon: Copy,
      disabled: mutations.duplicate.isPending,
      onSelect: copy,
    },
    can(order, "close") && {
      id: "close",
      label: t("purchasing:orders.actions.close"),
      icon: LockKeyhole,
      onSelect: () => setStep("close"),
    },
    can(order, "cancel") && {
      id: "cancel",
      label: t("purchasing:orders.actions.cancel"),
      icon: Ban,
      destructive: true,
      onSelect: () => setStep("cancel"),
    },
    can(order, "delete") && {
      id: "delete",
      label: t("purchasing:orders.actions.delete"),
      icon: Trash2,
      destructive: true,
      onSelect: () => setStep("delete"),
    },
  ];

  let primary: ReactNode = null;
  if (can(order, "release")) {
    primary = (
      <RecordPrimaryAction
        icon={CheckCheck}
        label={t("purchasing:orders.actions.release")}
        disabled={order.lines.length === 0}
        onClick={() => setStep("release")}
      />
    );
  } else if (canReceive && onlyDropShip && dropShips?.canReceive) {
    primary = (
      <RecordPrimaryAction
        icon={Truck}
        label={t("purchasing:dropShip.record")}
        onClick={() => setDropShipOpen(true)}
      />
    );
  } else if (canReceive) {
    primary = (
      <RecordPrimaryAction
        icon={PackageCheck}
        label={t("purchasing:orders.actions.receive")}
        onClick={() => setStep("receive")}
      />
    );
  } else if (can(order, "withdraw")) {
    primary = (
      <RecordPrimaryAction
        icon={Undo2}
        label={t("purchasing:orders.actions.withdraw")}
        variant="outline"
        onClick={() => setStep("withdraw")}
      />
    );
  } else if (can(order, "reopen")) {
    primary = (
      <RecordPrimaryAction
        icon={RotateCcw}
        label={t("purchasing:orders.actions.reopen")}
        variant="outline"
        onClick={() => setStep("reopen")}
      />
    );
  }

  const due = released && !done ? nextDue(order) : null;
  const note = (id: string, title: string, text: string | null) =>
    text && (
      <RecordSection id={id} title={title}>
        <p className="whitespace-pre-line break-words text-sm">{text}</p>
      </RecordSection>
    );

  return (
    <>
      <RecordPageShell
        title={order.supplier.name}
        number={order.number}
        place={t("purchasing:title")}
        back={back}
        revision={
          released && (
            <span className="text-muted-foreground text-xs">
              {t("purchasing:orders.revision", { revision: order.revision })}
            </span>
          )
        }
        status={<OrderStatusBadge order={order} />}
        meta={
          <>
            <span>
              {t("purchasing:orders.createdBy", {
                name: order.createdBy?.name ?? t("purchasing:orders.someone"),
                date: formatDateMedium(order.createdAt, i18n.language),
              })}
            </span>
            {due && <DueDay dueDate={due.dueDate} late={due.late} />}
          </>
        }
        primaryAction={
          <>
            <RecordFavoriteButton
              workspaceId={workspaceId}
              recordType={ORDER_RECORD}
              recordId={order.id}
              name={`${order.number} ${order.supplier.name}`}
              path={`purchasing/orders/${order.id}`}
            />
            {sendFirst && (
              <RecordPrimaryAction
                icon={Mail}
                label={t("purchasing:orders.actions.send")}
                variant="outline"
                onClick={() => setStep("email")}
              />
            )}
            {primary}
          </>
        }
        moreActions={actions.filter((action) => action !== false)}
        banner={
          <OrderBanner
            workspaceId={workspaceId}
            order={order}
            onDiscard={() => setStep("discard")}
          />
        }
        tabs={[
          {
            value: "order",
            label: t("purchasing:orders.views.order"),
            icon: LayoutList,
          },
          ...(released
            ? [
                {
                  value: "receipts",
                  label: t("purchasing:orders.views.receipts"),
                  icon: PackageOpen,
                  badge:
                    order.receipts.length > 0 ? (
                      <span className="text-muted-foreground text-xs tabular-nums">
                        {order.receipts.length}
                      </span>
                    ) : undefined,
                },
                {
                  value: "revisions",
                  label: t("purchasing:orders.views.revisions"),
                  icon: GitBranchPlus,
                },
              ]
            : []),
          {
            value: "files",
            label: t("purchasing:orders.views.files"),
            icon: Paperclip,
          },
          {
            value: "history",
            label: t("purchasing:orders.views.history"),
            icon: History,
          },
        ]}
        tab={view}
        onTabChange={(next) =>
          void navigate({
            to: "/dashboard/workspace/$workspaceId/purchasing/orders/$orderId",
            params: { workspaceId, orderId: order.id },
            search: next === "order" ? {} : { view: next },
            replace: true,
          })
        }
        properties={<OrderProperties workspaceId={workspaceId} order={order} />}
      >
        {view === "order" && (
          <div className="flex min-w-0 flex-col gap-8">
            <OrderLinesSection
              workspaceId={workspaceId}
              order={order}
              mutations={mutations}
            />
            <PurchaseOrderDropShipSection
              workspaceId={workspaceId}
              order={order}
              dropShips={dropShips}
              receiveOpen={dropShipOpen}
              onReceiveOpenChange={setDropShipOpen}
            />
            {note(
              "order-confirmation-heading",
              t("purchasing:orders.confirmationNote"),
              order.acknowledgementNote,
            )}
            {note(
              "order-supplier-notes-heading",
              t("purchasing:orders.fields.supplierNotes"),
              order.supplierNotes,
            )}
            {note(
              "order-internal-notes-heading",
              t("purchasing:orders.fields.internalNotes"),
              order.internalNotes,
            )}
            <RecordNcrs
              workspaceId={workspaceId}
              recordType="purchase_order"
              recordId={order.id}
            />
            <RecordTasksPanel
              workspaceId={workspaceId}
              recordType={ORDER_RECORD}
              recordId={order.id}
              canEdit={mayUpdate}
              closed={done}
              defaultTaskTitle={order.number}
            />
          </div>
        )}
        {view === "receipts" && (
          <OrderReceipts
            workspaceId={workspaceId}
            order={order}
            action={
              canReceive && (
                <Button size="sm" onClick={() => setStep("receive")}>
                  <PackageCheck aria-hidden />
                  {t("purchasing:orders.actions.receive")}
                </Button>
              )
            }
          />
        )}
        {view === "revisions" && (
          <OrderRevisions
            workspaceId={workspaceId}
            order={order}
            downloading={downloading}
            onDownload={(revision) => void download(revision)}
          />
        )}
        {view === "files" && (
          <RecordFiles
            workspaceId={workspaceId}
            recordType={ORDER_RECORD}
            recordId={order.id}
            canEdit={mayUpdate}
          />
        )}
        {view === "history" && (
          <div className="flex min-w-0 flex-col gap-8">
            <RecordComments
              workspaceId={workspaceId}
              recordType={ORDER_RECORD}
              recordId={order.id}
            />
            <RecordHistory
              workspaceId={workspaceId}
              recordType={ORDER_RECORD}
              recordId={order.id}
              {...history}
            />
          </div>
        )}
      </RecordPageShell>
      <ReturnLinesDialog
        workspaceId={workspaceId}
        orderId={order.id}
        open={returnOpen}
        onOpenChange={setReturnOpen}
      />
      {billOpen && (
        <BillCreateDialog
          workspaceId={workspaceId}
          supplierId={order.supplier.id}
          orderIds={[order.id]}
          open={billOpen}
          onOpenChange={setBillOpen}
          onCreated={(bill) =>
            void navigate({
              to: "/dashboard/workspace/$workspaceId/purchasing/bills/$billId",
              params: { workspaceId, billId: bill.id },
            })
          }
        />
      )}
      <PriceChangesDialog
        open={pricesOpen}
        onOpenChange={setPricesOpen}
        preview={priceChanges}
        pending={mutations.savePrices.isPending}
        error={pricesError}
        onApply={applyPrices}
      />
      <OrderDialogs
        workspaceId={workspaceId}
        order={order}
        mutations={mutations}
        step={step}
        onStepChange={setStep}
      />
    </>
  );
}

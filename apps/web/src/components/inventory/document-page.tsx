import { Link, useNavigate } from "@tanstack/react-router";
import {
  ArrowLeftRight,
  CheckCheck,
  CircleSlash2,
  ClipboardX,
  FileDown,
  FilePen,
  History,
  ListTodo,
  type LucideIcon,
  PackageCheck,
  PackageOpen,
  Paperclip,
  Pencil,
  ReceiptText,
  Rows3,
  Send,
  Trash2,
  TriangleAlert,
  Undo2,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import RecordHistory from "@/components/app-record/record-history";
import RecordTasksPanel from "@/components/app-record/record-tasks-panel";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import WorkspaceLayout from "@/components/common/workspace-layout";
import {
  ConfirmDelete,
  EmptyState,
  LoadError,
  PropertyPanel,
  PropertyRow,
  RecordSkeleton,
  SectionEmpty,
} from "@/components/maintenance/maintenance-common";
import PageTitle from "@/components/page-title";
import {
  PdfNoteDialog,
  useRecordPdfDownload,
} from "@/components/pdf/download-pdf-button";
import { useLabelPrinting } from "@/components/printing/print-label-button";
import { RecordNcrs } from "@/components/quality/record-ncrs";
import {
  RecordComments,
  RecordFiles,
  type RecordPageAction,
  RecordPageShell,
  type RecordPageTab,
  RecordPrimaryAction,
} from "@/components/record-page";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { AppGate } from "@/components/workspace-apps/app-gate";
import type { StockDocument } from "@/fetchers/inventory/documents";
import {
  useDeleteDocument,
  useDocumentActions,
} from "@/hooks/mutations/inventory/use-document-mutations";
import { useStockDocument } from "@/hooks/queries/inventory/use-documents";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDateMedium, formatDateTime } from "@/lib/format";
import { HttpError } from "@/lib/http-error";
import type { ModuleSearch } from "@/lib/module-search";
import { toast } from "@/lib/toast";
import { inventoryErrorText } from "./count-errors";
import {
  CloseTransitDialog,
  PostDialog,
  PutAwayDialog,
  ReceiveDialog,
  usePostLabel,
  VoidDialog,
} from "./document-dialogs";
import { DocumentFormDialog } from "./document-form-dialog";
import {
  DocumentStatusBadge,
  KIND_ICONS,
  useDescribeWarning,
  useDocumentLabels,
} from "./document-labels";
import { DocumentLines } from "./document-lines";
import { DocumentMovements } from "./document-movements";
import { ShipmentUnits } from "./handling-unit-dialogs";
import { PickingSummary } from "./picking-parts";
import { ReceiptBillDialog } from "./receipt-bill";
import { useStockPosting } from "./use-stock-posting";

const RECORD_TYPE = "inventory_document";
const SECTIONS = ["lines", "movements", "tasks", "files", "history"] as const;
type Section = (typeof SECTIONS)[number];

/** One stock document: its lines, what they moved, tasks, files, history. */
export function DocumentPage({
  workspaceId,
  documentId,
  search,
}: {
  workspaceId: string;
  documentId: string;
  search: ModuleSearch;
}) {
  return (
    <AppGate workspaceId={workspaceId} appKey="inventory">
      <DocumentContent
        workspaceId={workspaceId}
        documentId={documentId}
        search={search}
      />
    </AppGate>
  );
}

/** Inside the gate, so nothing is fetched while the app is off. */
function DocumentContent({
  workspaceId,
  documentId,
  search,
}: {
  workspaceId: string;
  documentId: string;
  search: ModuleSearch;
}) {
  const { t } = useTranslation();
  const document = useStockDocument(workspaceId, documentId);
  const missing =
    document.error instanceof HttpError && document.error.status === 404;
  const back = (
    <TopBarBack
      label={t("inventory:documents.back")}
      link={
        <Link
          to="/dashboard/workspace/$workspaceId/inventory"
          params={{ workspaceId }}
          search={{ tab: "documents" }}
        />
      }
    />
  );
  if (document.data && !missing) {
    return (
      <DocumentView
        workspaceId={workspaceId}
        document={document.data}
        back={back}
        search={search}
      />
    );
  }
  return (
    <>
      <PageTitle title={t("inventory:title")} />
      <WorkspaceLayout title={t("inventory:title")} back={back}>
        {document.isPending ? (
          <RecordSkeleton />
        ) : missing ? (
          <EmptyState
            icon={<ClipboardX aria-hidden />}
            title={t("inventory:documents.notFoundTitle")}
            description={t("inventory:documents.notFoundDescription")}
          />
        ) : (
          <LoadError onRetry={() => void document.refetch()} />
        )}
      </WorkspaceLayout>
    </>
  );
}

type OpenDialog =
  | "edit"
  | "post"
  | "void"
  | "receive"
  | "close"
  | "putAway"
  | "delete";

function DocumentView({
  workspaceId,
  document,
  back,
  search,
}: {
  workspaceId: string;
  document: StockDocument;
  back: ReactNode;
  search: ModuleSearch;
}) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const labels = useDocumentLabels();
  const postLabel = usePostLabel();
  const { canMoveStock, canAdjustStock, canCreateSupplierBills } =
    useWorkspacePermission();
  const purchasingOn = useWorkspaceApps(workspaceId).isEnabled("purchasing");
  const [billing, setBilling] = useState(false);
  const { submit, withdraw, finish } = useDocumentActions(
    workspaceId,
    document.id,
  );
  const remove = useDeleteDocument(workspaceId);
  const posting = useStockPosting(workspaceId);
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const [noteFor, setNoteFor] = useState<"slip" | "issue" | null>(null);
  const [adding, setAdding] = useState(false);
  const pdf = { workspaceId, recordType: RECORD_TYPE, recordId: document.id };
  const slip = useRecordPdfDownload({ ...pdf, document: "packing-slip" });
  const receipt = useRecordPdfDownload({ ...pdf, document: "receipt" });
  const issue = useRecordPdfDownload({ ...pdf, document: "issue-slip" });
  const pickingPdf = useRecordPdfDownload({ ...pdf, document: "picking-list" });
  const certificate = useRecordPdfDownload({ ...pdf, document: "certificate" });
  const labelPrinting = useLabelPrinting({
    workspaceId,
    kind: "shipping",
    recordId: document.id,
    fileName: document.number,
  });

  const can = (action: string) => document.allowedActions.includes(action);
  const section: Section =
    SECTIONS.find((known) => known === search.view) ?? "lines";
  const { toSite, kind } = document;
  const kindLabel =
    document.purpose === "put_away" || document.purpose === "picking"
      ? labels.purpose[document.purpose]
      : labels.kind[kind];
  const title = document.partnerName
    ? t("inventory:documents.titleWithPartner", {
        kind: kindLabel,
        partner: document.partnerName,
      })
    : kindLabel;
  const KindIcon = KIND_ICONS[kind];

  const run = (request: () => Promise<unknown>, done: string) =>
    void posting.run(request, { onDone: () => toast.success(done) });

  // The next step of the document, else nothing: a finished one has none.
  const next: {
    icon: LucideIcon;
    label: string;
    onClick: () => void;
    loading?: boolean;
  } | null = can("submit")
    ? {
        icon: Send,
        label: t("inventory:documents.actions.submit"),
        loading: submit.isPending,
        onClick: () =>
          void posting.run((codes) => submit.mutateAsync(codes), {
            onDone: () =>
              toast.success(t("inventory:documents.toast.submitted")),
          }),
      }
    : can("receive")
      ? {
          icon: PackageOpen,
          label: t("inventory:documents.actions.receive"),
          onClick: () => setDialog("receive"),
        }
      : can("post") || can("ship")
        ? {
            icon: kind === "transfer" && toSite ? Send : PackageCheck,
            label: postLabel(document),
            onClick: () => setDialog("post"),
          }
        : can("put_away")
          ? {
              icon: PackageOpen,
              label: t("inventory:documents.actions.putAway"),
              onClick: () => setDialog("putAway"),
            }
          : null;

  const moreActions: RecordPageAction[] = [
    ...(can("edit")
      ? [
          {
            id: "edit",
            label: t("inventory:documents.actions.edit"),
            icon: Pencil,
            onSelect: () => setDialog("edit"),
          },
        ]
      : []),
    ...(can("finish")
      ? [
          {
            id: "finish",
            label: t("inventory:documents.actions.finish"),
            icon: CheckCheck,
            onSelect: () =>
              run(
                () => finish.mutateAsync(),
                t("inventory:documents.toast.finished"),
              ),
          },
        ]
      : []),
    ...(can("close_transit")
      ? [
          {
            id: "close",
            label: t("inventory:documents.closeTransit.title"),
            icon: CheckCheck,
            onSelect: () => setDialog("close"),
          },
        ]
      : []),
    ...(can("withdraw")
      ? [
          {
            id: "withdraw",
            label: t("inventory:documents.actions.withdraw"),
            icon: Undo2,
            onSelect: () =>
              run(
                () => withdraw.mutateAsync(),
                t("inventory:documents.toast.withdrawn"),
              ),
          },
        ]
      : []),
    ...(kind === "shipment" || toSite
      ? [
          {
            id: "packing-slip",
            label: slip.label,
            icon: FileDown,
            disabled: slip.busy,
            onSelect: () => void slip.download(),
          },
          {
            id: "packing-slip-note",
            label: t("inventory:documents.pdf.withNote"),
            icon: FilePen,
            disabled: slip.busy,
            onSelect: () => setNoteFor("slip"),
          },
        ]
      : []),
    // A bill for what this receipt brought in, straight from it.
    ...(kind === "receipt" &&
    document.status === "posted" &&
    document.source?.type === "purchase_order" &&
    purchasingOn &&
    canCreateSupplierBills()
      ? [
          {
            id: "bill",
            label: t("purchasing:orders.actions.createBill"),
            icon: ReceiptText,
            onSelect: () => setBilling(true),
          },
        ]
      : []),
    ...(kind === "shipment" && document.status === "posted"
      ? [
          {
            id: "certificate",
            label: certificate.label,
            icon: FileDown,
            disabled: certificate.busy,
            onSelect: () => void certificate.download(),
          },
        ]
      : []),
    ...(kind === "shipment" && labelPrinting.action
      ? [labelPrinting.action]
      : []),
    ...(kind === "receipt"
      ? [
          {
            id: "receipt",
            label: receipt.label,
            icon: FileDown,
            disabled: receipt.busy,
            onSelect: () => void receipt.download(),
          },
        ]
      : []),
    ...(document.picking
      ? [
          {
            id: "picking-list",
            label: pickingPdf.label,
            icon: FileDown,
            disabled: pickingPdf.busy,
            onSelect: () => void pickingPdf.download(),
          },
        ]
      : []),
    ...(kind === "issue"
      ? [
          {
            id: "issue-slip",
            label: issue.label,
            icon: FileDown,
            disabled: issue.busy,
            onSelect: () => void issue.download(),
          },
          {
            id: "issue-slip-note",
            label: t("inventory:documents.pdf.withNote"),
            icon: FilePen,
            disabled: issue.busy,
            onSelect: () => setNoteFor("issue"),
          },
        ]
      : []),
    ...(can("void")
      ? [
          {
            id: "void",
            label: t("inventory:documents.actions.void"),
            icon: CircleSlash2,
            destructive: true,
            onSelect: () => setDialog("void"),
          },
        ]
      : []),
    ...(can("delete")
      ? [
          {
            id: "delete",
            label: t("inventory:documents.actions.delete"),
            icon: Trash2,
            destructive: true,
            onSelect: () => setDialog("delete"),
          },
        ]
      : []),
  ];

  const tabs: RecordPageTab[] = [
    {
      value: "lines",
      label: t("inventory:documents.sections.lines"),
      icon: Rows3,
      badge:
        document.lines.length > 0 ? (
          <span className="text-muted-foreground text-xs tabular-nums">
            {document.lines.length}
          </span>
        ) : undefined,
    },
    {
      value: "movements",
      label: t("inventory:documents.sections.movements"),
      icon: ArrowLeftRight,
    },
    {
      value: "tasks",
      label: t("inventory:documents.sections.tasks"),
      icon: ListTodo,
    },
    {
      value: "files",
      label: t("inventory:documents.sections.files"),
      icon: Paperclip,
    },
    {
      value: "history",
      label: t("inventory:documents.sections.history"),
      icon: History,
    },
  ];

  const mayWrite = kind === "adjustment" ? canAdjustStock() : canMoveStock();
  const dialogProps = (name: OpenDialog) => ({
    workspaceId,
    document,
    open: dialog === name,
    onOpenChange: (open: boolean) => setDialog(open ? name : null),
  });

  return (
    <>
      <RecordPageShell
        title={title}
        number={document.number}
        place={t("inventory:title")}
        back={back}
        status={<DocumentStatusBadge document={document} />}
        thumbnail={
          <KindIcon aria-hidden className="size-6 text-muted-foreground" />
        }
        meta={
          <span>
            {t("inventory:documents.createdBy", {
              name:
                document.createdBy?.name ?? t("inventory:documents.someone"),
              date: formatDateMedium(document.createdAt, i18n.language),
            })}
          </span>
        }
        primaryAction={
          next && (
            <RecordPrimaryAction
              icon={next.icon}
              label={next.label}
              loading={next.loading || posting.pending}
              onClick={next.onClick}
            />
          )
        }
        moreActions={moreActions}
        banner={
          <DocumentBanner workspaceId={workspaceId} document={document} />
        }
        tabs={tabs}
        tab={section}
        onTabChange={(value) =>
          void navigate({
            to: "/dashboard/workspace/$workspaceId/inventory/documents/$documentId",
            params: { workspaceId, documentId: document.id },
            search: value === "lines" ? {} : { view: value },
            replace: true,
          })
        }
        properties={
          <DocumentProperties workspaceId={workspaceId} document={document} />
        }
      >
        {section === "lines" && document.picking && (
          <PickingSummary workspaceId={workspaceId} document={document} />
        )}
        {section === "lines" && (
          <DocumentLines
            workspaceId={workspaceId}
            document={document}
            adding={adding}
            onAddingChange={setAdding}
          />
        )}
        {section === "lines" && kind === "shipment" && (
          <div className="mt-4 empty:hidden">
            <ShipmentUnits
              workspaceId={workspaceId}
              documentId={document.id}
              siteId={document.site?.id ?? null}
              status={document.status}
            />
          </div>
        )}
        {section === "movements" &&
          (document.movements.length === 0 ? (
            <SectionEmpty>
              {t("inventory:documents.movementsEmpty")}
            </SectionEmpty>
          ) : (
            <DocumentMovements document={document} />
          ))}
        {section === "tasks" && (
          <div className="flex flex-col gap-8">
            <RecordNcrs
              workspaceId={workspaceId}
              recordType="inventory_document"
              recordId={document.id}
            />
            <RecordTasksPanel
              workspaceId={workspaceId}
              recordType={RECORD_TYPE}
              recordId={document.id}
              canEdit={mayWrite}
              defaultTaskTitle={document.number}
            />
          </div>
        )}
        {section === "files" && (
          <RecordFiles
            workspaceId={workspaceId}
            recordType={RECORD_TYPE}
            recordId={document.id}
            canEdit={mayWrite}
          />
        )}
        {section === "history" && (
          <div className="flex flex-col gap-8">
            <RecordComments
              workspaceId={workspaceId}
              recordType={RECORD_TYPE}
              recordId={document.id}
            />
            <DocumentHistory workspaceId={workspaceId} document={document} />
          </div>
        )}
      </RecordPageShell>
      {posting.dialog}
      {billing && document.source && (
        <ReceiptBillDialog
          workspaceId={workspaceId}
          orderId={document.source.id}
          onOpenChange={setBilling}
        />
      )}
      <DocumentFormDialog {...dialogProps("edit")} />
      <PostDialog {...dialogProps("post")} />
      <VoidDialog {...dialogProps("void")} />
      {noteFor && (
        <PdfNoteDialog
          pdf={noteFor === "slip" ? slip : issue}
          onClose={() => setNoteFor(null)}
        />
      )}
      <ReceiveDialog {...dialogProps("receive")} />
      <PutAwayDialog {...dialogProps("putAway")} />
      <CloseTransitDialog
        {...dialogProps("close")}
        mayWriteOff={canAdjustStock()}
      />
      <ConfirmDelete
        name={document.number}
        description={t("inventory:documents.deleteDescription")}
        open={dialog === "delete"}
        onOpenChange={(open) => setDialog(open ? "delete" : null)}
        pending={remove.isPending}
        onConfirm={() =>
          remove.mutate(document.id, {
            onSuccess: () => {
              toast.success(
                t("inventory:documents.toast.deleted", {
                  number: document.number,
                }),
              );
              void navigate({
                to: "/dashboard/workspace/$workspaceId/inventory",
                params: { workspaceId },
                search: { tab: "documents" },
                replace: true,
              });
            },
            onError: (caught) =>
              toast.error(
                inventoryErrorText(
                  caught,
                  t("inventory:documents.toast.failed"),
                ),
              ),
          })
        }
      />
      {labelPrinting.dialog}
    </>
  );
}

/** Why the document can't go on, or why it no longer counts. */
function DocumentBanner({
  workspaceId,
  document,
}: {
  workspaceId: string;
  document: StockDocument;
}) {
  const { t, i18n } = useTranslation();
  const { approval, status } = document;
  if (status === "voided") {
    return (
      <Alert>
        <CircleSlash2 aria-hidden />
        <AlertDescription className="text-foreground">
          {t("inventory:documents.voidedBanner", {
            name: document.voidedBy?.name ?? t("inventory:documents.someone"),
            date: document.voidedAt
              ? formatDateTime(document.voidedAt, i18n.language)
              : "",
            reason: document.voidReason ?? "",
          })}
        </AlertDescription>
      </Alert>
    );
  }
  if (status === "in_approval") {
    const approved = approval?.status === "approved";
    return (
      <Alert variant={approved ? "success" : "warning"}>
        {approved ? <CheckCheck aria-hidden /> : <TriangleAlert aria-hidden />}
        <AlertDescription className="text-foreground">
          <span>
            {approved
              ? t("inventory:documents.approvedBanner")
              : t("inventory:documents.approvalBanner")}{" "}
            {approval?.task && (
              <TaskLink workspaceId={workspaceId} task={approval.task} />
            )}
          </span>
        </AlertDescription>
      </Alert>
    );
  }
  if (status === "draft" && document.needsApproval) {
    return (
      <Alert>
        <TriangleAlert aria-hidden />
        <AlertDescription className="text-foreground">
          {t("inventory:documents.needsApprovalBanner")}
        </AlertDescription>
      </Alert>
    );
  }
  return null;
}

function TaskLink({
  workspaceId,
  task,
}: {
  workspaceId: string;
  task: NonNullable<StockDocument["task"]>;
}) {
  return (
    <Link
      to="/dashboard/workspace/$workspaceId/project/$projectId/task/$taskId"
      params={{ workspaceId, projectId: task.projectId, taskId: task.id }}
      className="min-w-0 break-words font-medium underline-offset-2 hover:underline"
    >
      {task.key} {task.title}
    </Link>
  );
}

/** The order, return or job a document belongs to, linked to its page. */
function SourceLink({
  workspaceId,
  source,
}: {
  workspaceId: string;
  source: NonNullable<StockDocument["source"]>;
}) {
  const { t } = useTranslation();
  const className = "underline-offset-2 hover:underline";
  const label = (fallback: string) => source.number ?? fallback;
  switch (source.type) {
    case "work_order":
      return (
        <Link
          to="/dashboard/workspace/$workspaceId/production/orders/$orderId"
          params={{ workspaceId, orderId: source.id }}
          className={className}
        >
          {label(t("inventory:documents.sourceWorkOrder"))}
        </Link>
      );
    case "sales_order":
      return (
        <Link
          to="/dashboard/workspace/$workspaceId/sales/orders/$orderId"
          params={{ workspaceId, orderId: source.id }}
          className={className}
        >
          {label(t("inventory:documents.sourceSalesOrder"))}
        </Link>
      );
    case "service_return":
      return (
        <Link
          to="/dashboard/workspace/$workspaceId/service/returns/$returnId"
          params={{ workspaceId, returnId: source.id }}
          className={className}
        >
          {label(t("inventory:documents.sourceReturn"))}
        </Link>
      );
    case "service_job":
      return (
        <Link
          to="/dashboard/workspace/$workspaceId/service/jobs/$jobId"
          params={{ workspaceId, jobId: source.id }}
          className={className}
        >
          {label(t("inventory:documents.sourceServiceJob"))}
        </Link>
      );
    case "maintenance_order":
      return (
        <Link
          to="/dashboard/workspace/$workspaceId/maintenance/orders/$orderId"
          params={{ workspaceId, orderId: source.id }}
          className={className}
        >
          {label(t("maintenance:spareParts.sourceOrder"))}
        </Link>
      );
    default:
      return (
        <Link
          to="/dashboard/workspace/$workspaceId/purchasing/orders/$orderId"
          params={{ workspaceId, orderId: source.id }}
          className={className}
        >
          {label(t("inventory:documents.sourceOrder"))}
        </Link>
      );
  }
}

function DocumentProperties({
  workspaceId,
  document,
}: {
  workspaceId: string;
  document: StockDocument;
}) {
  const { t, i18n } = useTranslation();
  const labels = useDocumentLabels();
  const day = (value: string) =>
    formatDateMedium(`${value}T00:00:00`, i18n.language);
  const row = (label: string, value: ReactNode) =>
    value ? <PropertyRow label={label}>{value}</PropertyRow> : null;
  const by = (
    when: string | Date | null,
    person: StockDocument["createdBy"],
  ): ReactNode =>
    when
      ? t("inventory:documents.byOn", {
          name: person?.name ?? t("inventory:documents.someone"),
          date: formatDateTime(when, i18n.language),
        })
      : null;
  return (
    <PropertyPanel title={t("inventory:documents.details")}>
      {row(
        document.toSite
          ? t("inventory:documents.form.fromSite")
          : t("inventory:documents.form.site"),
        document.site?.name,
      )}
      {row(t("inventory:documents.form.toSite"), document.toSite?.name)}
      {row(
        t("inventory:documents.source"),
        document.source && (
          <SourceLink workspaceId={workspaceId} source={document.source} />
        ),
      )}
      {row(
        t("purchasing:dropShip.bookedWith"),
        document.linkedDocument && (
          <Link
            to="/dashboard/workspace/$workspaceId/inventory/documents/$documentId"
            params={{ workspaceId, documentId: document.linkedDocument.id }}
            className="font-mono underline-offset-2 hover:underline"
          >
            {document.linkedDocument.number}
          </Link>
        ),
      )}
      {row(
        t("inventory:documents.form.purpose"),
        document.purpose && labels.purpose[document.purpose],
      )}
      {row(
        document.kind === "shipment"
          ? t("inventory:documents.form.partnerTo")
          : t("inventory:documents.form.partnerFrom"),
        document.partnerName,
      )}
      {row(t("inventory:documents.form.reference"), document.reference)}
      {row(
        t("inventory:documents.post.date"),
        document.postingDate && day(document.postingDate),
      )}
      {row(t("purchasing:shipping.method"), document.shippingMethod)}
      {row(t("purchasing:shipping.incoterm"), document.incoterm)}
      {row(t("inventory:documents.form.carrier"), document.carrier)}
      {row(t("inventory:documents.form.tracking"), document.trackingNumber)}
      {/* Only a transfer between sites leaves and arrives at two moments. */}
      {row(
        t("inventory:documents.shippedBy"),
        (document.toSite || document.kind === "shipment") &&
          by(document.shippedAt, document.shippedBy),
      )}
      {row(
        document.toSite
          ? t("inventory:documents.receivedBy")
          : t("inventory:documents.postedBy"),
        document.kind !== "shipment" &&
          by(document.postedAt, document.postedBy),
      )}
      {row(
        t("inventory:documents.task"),
        document.task && (
          <TaskLink workspaceId={workspaceId} task={document.task} />
        ),
      )}
      {row(
        t("inventory:documents.form.notes"),
        document.notes && (
          <span className="whitespace-pre-wrap break-words">
            {document.notes}
          </span>
        ),
      )}
      {document.status === "posted" && !document.stockPosted && (
        <PropertyRow label={t("inventory:documents.stock")}>
          {t("inventory:documents.noStockPosted")}
        </PropertyRow>
      )}
    </PropertyPanel>
  );
}

function DocumentHistory({
  workspaceId,
  document,
}: {
  workspaceId: string;
  document: StockDocument;
}) {
  const { t } = useTranslation();
  const describeWarning = useDescribeWarning();
  const labels = useDocumentLabels();
  const describeAction = (
    action: string,
    changes: Record<string, unknown>,
  ): string | null => {
    const text = (key: string) =>
      typeof changes[key] === "string" ? (changes[key] as string) : "";
    const count = typeof changes.lines === "number" ? changes.lines : 1;
    const item = text("item");
    switch (action) {
      case "lines_added":
        return t("inventory:documents.history.linesAdded", { count });
      case "line_changed":
        return t("inventory:documents.history.lineChanged");
      case "line_removed":
        return t("inventory:documents.history.lineRemoved");
      case "submitted":
        return t("inventory:documents.history.submitted");
      case "withdrawn":
        return t("inventory:documents.history.withdrawn");
      case "approval_approved":
        return t("inventory:documents.history.approved");
      case "approval_rejected":
        return t("inventory:documents.history.rejected");
      case "approval_changes_requested":
        return t("inventory:documents.history.changesRequested");
      case "approval_cancelled":
        return t("inventory:documents.history.approvalCancelled");
      case "auto_post_refused":
        return t("inventory:documents.history.autoPostRefused");
      case "posted":
        return t("inventory:documents.history.posted");
      case "shipped":
        return t("inventory:documents.history.shipped");
      case "line_moved":
        return t("inventory:documents.history.lineMoved", { count });
      case "line_taken_back":
        return t("inventory:documents.history.lineTakenBack", { item });
      case "finished":
        return t("inventory:documents.history.finished");
      case "received":
        return t("inventory:documents.history.received");
      case "received_part":
        return t("inventory:documents.history.receivedPart");
      case "rest_returned":
        return t("inventory:documents.history.restReturned");
      case "rest_lost":
        return t("inventory:documents.history.restLost");
      case "voided":
        return t("inventory:documents.history.voided", {
          reason: text("reason"),
        });
      case "line_corrected": {
        const quantity = changes.quantity as
          | { from?: unknown; to?: unknown }
          | undefined;
        return t("inventory:documents.history.lineCorrected", {
          item,
          from: String(quantity?.from ?? ""),
          to: String(quantity?.to ?? ""),
          note: text("note"),
        });
      }
      case "inspection_pending":
        return t("inventory:documents.history.inspectionPending", { item });
      case "inspection_passed":
        return t("inventory:documents.history.inspectionPassed", { item });
      case "inspection_failed":
        return t("inventory:documents.history.inspectionFailed", { item });
      case "inspection_started":
        return t("inventory:documents.history.inspectionStarted", { item });
      case "issue_opened":
        return t("inventory:documents.history.issueOpened", { item });
      case "put_away":
        return t("inventory:documents.history.putAway", {
          number: text("transfer"),
        });
      default:
        return null;
    }
  };
  const describeField = (field: string): string | null => {
    switch (field) {
      case "number":
        return t("inventory:documents.number");
      case "lines":
        return t("inventory:documents.sections.lines");
      case "site":
        return document.kind === "transfer"
          ? t("inventory:documents.form.fromSite")
          : t("inventory:documents.form.site");
      case "toSite":
        return t("inventory:documents.form.toSite");
      case "purpose":
        return t("inventory:documents.form.purpose");
      case "partnerName":
        return document.kind === "shipment"
          ? t("inventory:documents.form.partnerTo")
          : t("inventory:documents.form.partnerFrom");
      case "reference":
        return t("inventory:documents.form.reference");
      case "shippingMethod":
        return t("purchasing:shipping.method");
      case "incoterm":
        return t("purchasing:shipping.incoterm");
      case "carrier":
        return t("inventory:documents.form.carrier");
      case "trackingNumber":
        return t("inventory:documents.form.tracking");
      case "notes":
        return t("inventory:documents.form.notes");
      default:
        return null;
    }
  };
  return (
    <RecordHistory
      workspaceId={workspaceId}
      recordType={RECORD_TYPE}
      recordId={document.id}
      describeAction={describeAction}
      describeWarning={describeWarning}
      describeField={describeField}
      describeValue={(field, value) =>
        field === "purpose" ? (labels.purpose[value] ?? null) : null
      }
    />
  );
}

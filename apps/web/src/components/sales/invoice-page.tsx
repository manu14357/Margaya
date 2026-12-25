import { Link, useNavigate } from "@tanstack/react-router";
import {
  Ban,
  CheckCheck,
  CircleDollarSign,
  ClipboardX,
  Copy,
  FileDown,
  History,
  LayoutList,
  Mail,
  Paperclip,
  Pencil,
  Trash2,
  Undo2,
} from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { PreflightDialog } from "@/components/app-record/preflight-dialog";
import RecordFavoriteButton from "@/components/app-record/record-favorite-button";
import RecordHistory from "@/components/app-record/record-history";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import Layout from "@/components/common/layout";
import { CustomerFiles } from "@/components/customers/customer-files";
import { CustomerLink } from "@/components/customers/customer-parts";
import { useAskedSave } from "@/components/customers/customer-ui";
import { submissionKey } from "@/components/inventory/count-errors";
import {
  EmptyState,
  LoadError,
  PropertyPanel,
  PropertyRow,
  RecordSection,
  RecordSkeleton,
} from "@/components/maintenance/maintenance-common";
import PageTitle from "@/components/page-title";
import { ReasonDialog } from "@/components/purchasing/order-step-dialogs";
import {
  ConfirmStep,
  trimZeros,
  useDay,
} from "@/components/purchasing/quote-ui";
import { TEXT_LINK } from "@/components/purchasing/supplier-ui";
import { RecordComments } from "@/components/record-page/record-comments";
import {
  type RecordPageAction,
  RecordPageShell,
  RecordPrimaryAction,
} from "@/components/record-page/record-page-shell";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { AppGate } from "@/components/workspace-apps/app-gate";
import {
  type CreatedInvoice,
  downloadInvoicePdf,
  type Invoice,
} from "@/fetchers/sales/invoices";
import { useInvoiceMutations } from "@/hooks/mutations/sales/use-invoice-mutations";
import { useInvoice } from "@/hooks/queries/sales/use-invoices";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDateMedium } from "@/lib/format";
import { HttpError } from "@/lib/http-error";
import type { ModuleSearch } from "@/lib/module-search";
import { saveFile } from "@/lib/save-file";
import { toast } from "@/lib/toast";
import { InvoiceEditDialog } from "./invoice-edit-dialog";
import { InvoiceEmailDialog } from "./invoice-email-dialog";
import { InvoiceLinesSection } from "./invoice-lines";
import { InvoicePayDialog } from "./invoice-pay-dialog";
import {
  can,
  INVOICE_RECORD,
  type InvoiceApp,
  InvoiceDay,
  useInvoiceError,
  useInvoiceHistory,
  useInvoiceProblem,
} from "./invoice-ui";
import { InvoiceStatusBadge } from "./status";

const VIEWS = ["invoice", "files", "history"] as const;
type View = (typeof VIEWS)[number];
type Step = "edit" | "email" | "send" | "pay" | "unpay" | "void" | "delete";

const PAGE = {
  sales: "/dashboard/workspace/$workspaceId/sales/invoices/$invoiceId",
  service: "/dashboard/workspace/$workspaceId/service/invoices/$invoiceId",
} as const;

type InvoicePageProps = {
  workspaceId: string;
  invoiceId: string;
  search: ModuleSearch;
  /** The module it was opened from: Service has invoices without Sales. */
  app?: InvoiceApp;
};

/** One invoice: its lines and totals, sending, paying, files and history. */
export function InvoicePage({ app = "sales", ...props }: InvoicePageProps) {
  const { t } = useTranslation();
  return (
    <AppGate workspaceId={props.workspaceId} appKey={app}>
      <PageTitle title={t("sales:tabs.invoices")} />
      <InvoiceLoader {...props} app={app} />
    </AppGate>
  );
}

/** Inside the gate, so nothing is fetched while the module is off. */
function InvoiceLoader({
  workspaceId,
  invoiceId,
  search,
  app,
}: Required<InvoicePageProps>) {
  const { t } = useTranslation();
  const invoice = useInvoice(workspaceId, invoiceId);
  const missing =
    invoice.error instanceof HttpError &&
    (invoice.error.status === 404 || invoice.error.status === 403);
  const place = app === "sales" ? t("sales:title") : t("service:title");
  const back = (
    <TopBarBack
      label={t("sales:invoices.back")}
      link={
        app === "sales" ? (
          <Link
            to="/dashboard/workspace/$workspaceId/sales"
            params={{ workspaceId }}
            search={{ tab: "invoices" }}
          />
        ) : (
          <Link
            to="/dashboard/workspace/$workspaceId/service"
            params={{ workspaceId }}
            search={{ tab: "invoices" }}
          />
        )
      }
    />
  );
  if (invoice.data && !missing) {
    return (
      <InvoiceView
        key={invoice.data.id}
        app={app}
        place={place}
        workspaceId={workspaceId}
        invoice={invoice.data}
        back={back}
        search={search}
      />
    );
  }
  return (
    <Layout>
      <Layout.TopBar title={place} back={back} />
      <Layout.Content>
        {invoice.isPending ? (
          <RecordSkeleton />
        ) : missing ? (
          <EmptyState
            icon={<ClipboardX aria-hidden />}
            title={t("sales:invoices.notFoundTitle")}
            description={t("sales:invoices.notFoundDescription")}
          />
        ) : (
          <LoadError onRetry={() => void invoice.refetch()} />
        )}
      </Layout.Content>
    </Layout>
  );
}

function InvoiceView({
  workspaceId,
  invoice,
  back,
  place,
  app,
  search,
}: {
  workspaceId: string;
  invoice: Invoice;
  back: ReactNode;
  place: string;
  app: InvoiceApp;
  search: ModuleSearch;
}) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const permissions = useWorkspacePermission();
  const mutations = useInvoiceMutations(workspaceId, invoice.id);
  const describe = useInvoiceProblem();
  const explain = useInvoiceError();
  const history = useInvoiceHistory();
  const [step, setStep] = useState<Step | null>(null);
  const [downloading, setDownloading] = useState(false);
  // One key until a copy was made: a double click copies once.
  const copyKey = useRef(submissionKey());
  const failed = (caught: unknown) => toast.error(explain(caught));
  const asked = useAskedSave<unknown>(failed);

  const view: View = VIEWS.find((value) => value === search.view) ?? "invoice";
  const mayUpdate = permissions.canUpdateSalesInvoices();
  const dialog = (name: Step) => ({
    open: step === name,
    onOpenChange: (open: boolean) => setStep(open ? name : null),
  });

  const download = async () => {
    if (downloading) return;
    setDownloading(true);
    const pending = toast.loading(t("sales:invoices.toast.pdf"));
    try {
      const file = await downloadInvoicePdf(
        { workspaceId, invoiceId: invoice.id },
        i18n.language,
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
    void asked.save(async (acknowledgedWarnings) => {
      const created: CreatedInvoice = await mutations.copy.mutateAsync({
        acknowledgedWarnings,
        idempotencyKey: copyKey.current,
      });
      copyKey.current = submissionKey();
      toast.success(
        t("sales:invoices.toast.created", { number: created.number }),
      );
      void navigate({
        to: PAGE[app],
        params: { workspaceId, invoiceId: created.id },
      });
    });
  const markSent = () => {
    setStep(null);
    void asked.save(async (acknowledgedWarnings) => {
      await mutations.send.mutateAsync(acknowledgedWarnings);
      toast.success(t("sales:invoices.toast.sent"));
    });
  };

  const draft = invoice.status === "draft";
  const empty = invoice.lines.length === 0;
  // An email carries the prices.
  const canEmail = can(invoice, "email") && !invoice.pricesHidden;
  const actions: (RecordPageAction | false)[] = [
    can(invoice, "edit") && {
      id: "edit",
      label: t("sales:invoices.actions.edit"),
      icon: Pencil,
      onSelect: () => setStep("edit"),
    },
    canEmail &&
      !draft && {
        id: "email",
        label: invoice.emailedAt
          ? t("sales:invoices.actions.emailAgain")
          : t("sales:invoices.actions.email"),
        icon: Mail,
        onSelect: () => setStep("email"),
      },
    can(invoice, "send") &&
      canEmail && {
        id: "send",
        label: t("sales:invoices.actions.markSent"),
        icon: CheckCheck,
        disabled: empty,
        onSelect: () => setStep("send"),
      },
    {
      id: "pdf",
      label: draft
        ? t("sales:invoices.actions.pdfDraft")
        : t("sales:invoices.actions.pdf"),
      icon: FileDown,
      disabled: downloading,
      onSelect: () => void download(),
    },
    permissions.canCreateSalesInvoices() && {
      id: "copy",
      label: t("sales:invoices.actions.copy"),
      icon: Copy,
      disabled: mutations.copy.isPending,
      onSelect: copy,
    },
    can(invoice, "unpay") && {
      id: "unpay",
      label: t("sales:invoices.actions.unpay"),
      icon: Undo2,
      onSelect: () => setStep("unpay"),
    },
    can(invoice, "void") && {
      id: "void",
      label: t("sales:invoices.actions.void"),
      icon: Ban,
      destructive: true,
      onSelect: () => setStep("void"),
    },
    can(invoice, "delete") && {
      id: "delete",
      label: t("sales:invoices.actions.delete"),
      icon: Trash2,
      destructive: true,
      onSelect: () => setStep("delete"),
    },
  ];

  let primary: ReactNode = null;
  if (draft && canEmail) {
    primary = (
      <RecordPrimaryAction
        icon={Mail}
        label={t("sales:invoices.actions.email")}
        disabled={empty}
        onClick={() => setStep("email")}
      />
    );
  } else if (can(invoice, "send")) {
    primary = (
      <RecordPrimaryAction
        icon={CheckCheck}
        label={t("sales:invoices.actions.markSent")}
        disabled={empty}
        onClick={() => setStep("send")}
      />
    );
  } else if (can(invoice, "pay")) {
    primary = (
      <RecordPrimaryAction
        icon={CircleDollarSign}
        label={t("sales:invoices.actions.pay")}
        onClick={() => setStep("pay")}
      />
    );
  }

  const note = (id: string, title: string, text: string | null) =>
    text && (
      <RecordSection id={id} title={title}>
        <p className="whitespace-pre-line break-words text-sm">{text}</p>
      </RecordSection>
    );

  return (
    <>
      <RecordPageShell
        title={invoice.customer.name}
        number={invoice.number}
        place={place}
        back={back}
        status={<InvoiceStatusBadge status={invoice.status} />}
        meta={
          <>
            {invoice.kind === "credit_note" && (
              <span className="font-medium">
                {t("sales:invoices.creditNote")}
              </span>
            )}
            <span>
              {t("sales:invoices.createdBy", {
                name: invoice.createdBy?.name ?? t("sales:invoices.someone"),
                date: formatDateMedium(invoice.createdAt, i18n.language),
              })}
            </span>
            <InvoiceDay invoice={invoice} />
          </>
        }
        primaryAction={
          <>
            <RecordFavoriteButton
              workspaceId={workspaceId}
              recordType={INVOICE_RECORD}
              recordId={invoice.id}
              name={`${invoice.number} ${invoice.customer.name}`}
              path={`${app}/invoices/${invoice.id}`}
            />
            {primary}
          </>
        }
        moreActions={actions.filter((action) => action !== false)}
        banner={
          invoice.status === "voided" && (
            <Alert variant="warning">
              <Ban aria-hidden />
              <AlertTitle>
                {t("sales:invoices.voidedBy", {
                  name: invoice.voidedBy?.name ?? t("sales:invoices.someone"),
                  date: invoice.voidedAt
                    ? formatDateMedium(invoice.voidedAt, i18n.language)
                    : "",
                })}
              </AlertTitle>
              {invoice.voidReason && (
                <AlertDescription>{invoice.voidReason}</AlertDescription>
              )}
            </Alert>
          )
        }
        tabs={[
          {
            value: "invoice",
            label: t("sales:invoices.views.invoice"),
            icon: LayoutList,
          },
          {
            value: "files",
            label: t("sales:invoices.views.files"),
            icon: Paperclip,
          },
          {
            value: "history",
            label: t("sales:invoices.views.history"),
            icon: History,
          },
        ]}
        tab={view}
        onTabChange={(next) =>
          void navigate({
            to: PAGE[app],
            params: { workspaceId, invoiceId: invoice.id },
            search: next === "invoice" ? {} : { view: next },
            replace: true,
          })
        }
        properties={
          <InvoiceProperties
            app={app}
            workspaceId={workspaceId}
            invoice={invoice}
          />
        }
      >
        {view === "invoice" && (
          <div className="flex min-w-0 flex-col gap-8">
            <InvoiceLinesSection
              workspaceId={workspaceId}
              invoice={invoice}
              mutations={mutations}
            />
            {note(
              "invoice-terms-heading",
              t("sales:invoices.fields.terms"),
              invoice.terms,
            )}
            {note(
              "invoice-notes-heading",
              t("sales:invoices.fields.customerNotes"),
              invoice.customerNotes,
            )}
          </div>
        )}
        {view === "files" && (
          <CustomerFiles
            workspaceId={workspaceId}
            customerId={invoice.customer.id}
            recordType={INVOICE_RECORD}
            recordId={invoice.id}
            canEdit={mayUpdate}
          />
        )}
        {view === "history" && (
          <div className="flex min-w-0 flex-col gap-8">
            <RecordComments
              workspaceId={workspaceId}
              recordType={INVOICE_RECORD}
              recordId={invoice.id}
            />
            <RecordHistory
              workspaceId={workspaceId}
              recordType={INVOICE_RECORD}
              recordId={invoice.id}
              {...history}
            />
          </div>
        )}
      </RecordPageShell>

      <InvoiceEditDialog
        workspaceId={workspaceId}
        invoice={invoice}
        update={mutations.update}
        {...dialog("edit")}
      />
      <InvoiceEmailDialog
        workspaceId={workspaceId}
        invoice={invoice}
        email={mutations.email}
        {...dialog("email")}
      />
      <InvoicePayDialog
        invoice={invoice}
        pay={mutations.pay}
        {...dialog("pay")}
      />
      <ConfirmStep
        {...dialog("send")}
        title={t("sales:invoices.markSent.title", { number: invoice.number })}
        description={t("sales:invoices.markSent.description")}
        action={t("sales:invoices.actions.markSent")}
        pending={mutations.send.isPending}
        onConfirm={markSent}
      />
      <ConfirmStep
        {...dialog("unpay")}
        title={t("sales:invoices.unpay.title")}
        description={t("sales:invoices.unpay.description")}
        action={t("sales:invoices.actions.unpay")}
        pending={mutations.unpay.isPending}
        onConfirm={() =>
          mutations.unpay.mutate(undefined, {
            onSuccess: () => toast.success(t("sales:invoices.toast.unpaid")),
            onError: failed,
            onSettled: () => setStep(null),
          })
        }
      />
      <ReasonDialog
        {...dialog("void")}
        required
        title={t("sales:invoices.void.title", { number: invoice.number })}
        description={
          invoice.order
            ? t("sales:invoices.void.orderDescription", {
                order: invoice.order.number,
              })
            : t("sales:invoices.void.description")
        }
        submitLabel={t("sales:invoices.actions.void")}
        pending={mutations.voided.isPending}
        onSubmit={async (reason) => {
          await mutations.voided.mutateAsync(reason ?? "");
          toast.success(t("sales:invoices.toast.voided"));
        }}
      />
      <ConfirmStep
        {...dialog("delete")}
        destructive
        title={t("sales:invoices.delete.title", { number: invoice.number })}
        description={
          invoice.order
            ? t("sales:invoices.delete.orderDescription", {
                order: invoice.order.number,
              })
            : t("sales:invoices.delete.description")
        }
        action={t("sales:invoices.actions.delete")}
        pending={mutations.remove.isPending}
        onConfirm={() =>
          mutations.remove.mutate(undefined, {
            onSuccess: () => {
              toast.success(
                t("sales:invoices.toast.deleted", { number: invoice.number }),
              );
              void navigate(
                app === "sales"
                  ? {
                      to: "/dashboard/workspace/$workspaceId/sales",
                      params: { workspaceId },
                      search: { tab: "invoices" },
                    }
                  : {
                      to: "/dashboard/workspace/$workspaceId/service",
                      params: { workspaceId },
                      search: { tab: "invoices" },
                    },
              );
            },
            onError: failed,
          })
        }
      />
      <PreflightDialog {...asked.dialogProps} describe={describe} />
    </>
  );
}

/** The invoice beside its lines. Empty fields stay out of the way. */
function InvoiceProperties({
  app,
  workspaceId,
  invoice,
}: {
  app: InvoiceApp;
  workspaceId: string;
  invoice: Invoice;
}) {
  const { t, i18n } = useTranslation();
  const day = useDay();
  const { canReadSalesOrders, canReadServiceJobs } = useWorkspacePermission();
  const row = (label: string, value: ReactNode) =>
    value ? <PropertyRow label={label}>{value}</PropertyRow> : null;
  const { order, serviceJob } = invoice;

  return (
    <PropertyPanel title={t("sales:invoices.details")}>
      {row(
        t("sales:invoices.fields.customer"),
        <CustomerLink
          app={app}
          workspaceId={workspaceId}
          customerId={invoice.customer.id}
          name={invoice.customer.name}
          className="min-w-0 break-words"
        />,
      )}
      {row(
        t("sales:invoices.fields.contact"),
        invoice.contact && (
          <span className="min-w-0">
            <span className="block break-words">{invoice.contact.name}</span>
            {invoice.contact.email && (
              <a
                href={`mailto:${invoice.contact.email}`}
                className={`block break-all text-muted-foreground text-xs ${TEXT_LINK}`}
              >
                {invoice.contact.email}
              </a>
            )}
          </span>
        ),
      )}
      {row(
        t("sales:invoices.fields.billTo"),
        invoice.billTo.length > 0 && (
          <span className="min-w-0 whitespace-pre-line break-words">
            {invoice.billTo.join("\n")}
          </span>
        ),
      )}
      {row(
        t("sales:invoices.fields.order"),
        order &&
          (app === "sales" && canReadSalesOrders() ? (
            <Link
              to="/dashboard/workspace/$workspaceId/sales/orders/$orderId"
              params={{ workspaceId, orderId: order.id }}
              className={`font-mono ${TEXT_LINK}`}
            >
              {order.number}
            </Link>
          ) : (
            <span className="font-mono">{order.number}</span>
          )),
      )}
      {row(
        t("sales:invoices.fields.job"),
        serviceJob &&
          (canReadServiceJobs() ? (
            <Link
              to="/dashboard/workspace/$workspaceId/service/jobs/$jobId"
              params={{ workspaceId, jobId: serviceJob.id }}
              className={`font-mono ${TEXT_LINK}`}
            >
              {serviceJob.number}
            </Link>
          ) : (
            <span className="font-mono">{serviceJob.number}</span>
          )),
      )}
      {row(
        invoice.kind === "credit_note"
          ? t("sales:invoices.fields.creditReference")
          : t("sales:invoices.fields.customerPo"),
        invoice.customerPo,
      )}
      {row(t("sales:invoices.fields.invoiceDate"), day(invoice.invoiceDate))}
      {row(
        t("sales:invoices.fields.dueDate"),
        invoice.kind !== "credit_note" && day(invoice.dueDate),
      )}
      {row(
        t("sales:invoices.fields.taxPercent"),
        Number(invoice.taxPercent) > 0 && `${trimZeros(invoice.taxPercent)}%`,
      )}
      {row(
        t("sales:invoices.fields.sent"),
        invoice.sentAt && (
          <span className="min-w-0">
            {formatDateMedium(invoice.sentAt, i18n.language)}
            {invoice.sentBy && (
              <span className="block break-words text-muted-foreground text-xs">
                {invoice.sentBy.name}
              </span>
            )}
          </span>
        ),
      )}
      {row(
        t("sales:invoices.fields.emailed"),
        invoice.emailedAt && (
          <span className="min-w-0">
            {formatDateMedium(invoice.emailedAt, i18n.language)}
            <span className="block break-all text-muted-foreground text-xs">
              {invoice.emailedTo}
            </span>
          </span>
        ),
      )}
      {row(
        t("sales:invoices.fields.paid"),
        invoice.paidOn && (
          <span className="min-w-0">
            {day(invoice.paidOn)}
            {invoice.paidNote && (
              <span className="block break-words text-muted-foreground text-xs">
                {invoice.paidNote}
              </span>
            )}
          </span>
        ),
      )}
    </PropertyPanel>
  );
}

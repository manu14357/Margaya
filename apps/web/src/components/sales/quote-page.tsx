import { Link, useNavigate } from "@tanstack/react-router";
import {
  Ban,
  CheckCheck,
  ClipboardList,
  Copy,
  FileDown,
  FileX2,
  GitBranchPlus,
  History,
  LayoutList,
  Link2,
  Mail,
  Paperclip,
  Pencil,
  Send,
  ThumbsDown,
  Trash2,
} from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { QuoteHelp } from "@/components/ai-commercial/quote-help";
import RecordFavoriteButton from "@/components/app-record/record-favorite-button";
import RecordHistory from "@/components/app-record/record-history";
import RecordTasksPanel from "@/components/app-record/record-tasks-panel";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import Layout from "@/components/common/layout";
import { QuoteConfiguredLines } from "@/components/configurator/quote-configured-lines";
import { CustomerFiles } from "@/components/customers/customer-files";
import { submissionKey } from "@/components/inventory/count-errors";
import {
  EmptyState,
  LoadError,
  RecordSection,
  RecordSkeleton,
} from "@/components/maintenance/maintenance-common";
import PageTitle from "@/components/page-title";
import { RecordComments } from "@/components/record-page/record-comments";
import {
  type RecordPageAction,
  RecordPageShell,
  RecordPrimaryAction,
} from "@/components/record-page/record-page-shell";
import { AppGate } from "@/components/workspace-apps/app-gate";
import { downloadQuotePdf, type Quote } from "@/fetchers/sales/quotes";
import { useQuoteMutations } from "@/hooks/mutations/sales/use-quote-mutations";
import { useQuote } from "@/hooks/queries/sales/use-quotes";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDateMedium } from "@/lib/format";
import { HttpError } from "@/lib/http-error";
import type { ModuleSearch } from "@/lib/module-search";
import { saveFile } from "@/lib/save-file";
import { toast } from "@/lib/toast";
import { QuoteBanner } from "./quote-banner";
import { QuoteDialogs, type QuoteStep } from "./quote-dialogs";
import { QuoteLinesSection } from "./quote-lines";
import { QuoteProperties } from "./quote-properties";
import { QuoteRevisions } from "./quote-revisions";
import {
  can,
  isWon,
  QUOTE_RECORD,
  useQuoteError,
  useQuoteHistory,
  useQuoteName,
  ValidUntil,
} from "./quote-ui";
import { QuoteStatusBadge } from "./status";

const VIEWS = ["quote", "revisions", "files", "history"] as const;
type View = (typeof VIEWS)[number];

type QuotePageProps = {
  workspaceId: string;
  quoteId: string;
  search: ModuleSearch;
};

/** One quote: its lines and totals, revisions, files and history. */
export function QuotePage(props: QuotePageProps) {
  const { t } = useTranslation();
  return (
    <AppGate workspaceId={props.workspaceId} appKey="sales">
      <PageTitle title={t("sales:tabs.quotes")} />
      <QuoteLoader {...props} />
    </AppGate>
  );
}

/** Inside the gate, so nothing is fetched while Sales is off. */
function QuoteLoader({ workspaceId, quoteId, search }: QuotePageProps) {
  const { t } = useTranslation();
  const quote = useQuote(workspaceId, quoteId);
  const missing =
    quote.error instanceof HttpError &&
    (quote.error.status === 404 || quote.error.status === 403);
  const back = (
    <TopBarBack
      label={t("sales:quotes.back")}
      link={
        <Link
          to="/dashboard/workspace/$workspaceId/sales"
          params={{ workspaceId }}
          search={{ tab: "quotes" }}
        />
      }
    />
  );
  if (quote.data && !missing) {
    return (
      <QuoteView
        key={quote.data.id}
        workspaceId={workspaceId}
        quote={quote.data}
        back={back}
        search={search}
      />
    );
  }
  return (
    <Layout>
      <Layout.TopBar title={t("sales:title")} back={back} />
      <Layout.Content>
        {quote.isPending ? (
          <RecordSkeleton />
        ) : missing ? (
          <EmptyState
            icon={<FileX2 aria-hidden />}
            title={t("sales:quotes.notFoundTitle")}
            description={t("sales:quotes.notFoundDescription")}
          />
        ) : (
          <LoadError onRetry={() => void quote.refetch()} />
        )}
      </Layout.Content>
    </Layout>
  );
}

function QuoteView({
  workspaceId,
  quote,
  back,
  search,
}: {
  workspaceId: string;
  quote: Quote;
  back: ReactNode;
  search: ModuleSearch;
}) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const permissions = useWorkspacePermission();
  const mutations = useQuoteMutations(workspaceId, quote.id);
  const explain = useQuoteError();
  const history = useQuoteHistory();
  const nameOf = useQuoteName();
  const [step, setStep] = useState<QuoteStep | null>(null);
  const [downloading, setDownloading] = useState(false);
  // One key until the order was made: a double click makes one.
  const orderKey = useRef(submissionKey());

  const mayUpdate = permissions.canUpdateSalesQuotes();
  const draft = quote.status === "draft";
  const over =
    quote.status === "lost" ||
    quote.status === "cancelled" ||
    quote.status === "replaced";
  const revised = quote.revisions.length > 1;
  const wanted = VIEWS.find((value) => value === search.view) ?? "quote";
  const view: View = wanted === "revisions" && !revised ? "quote" : wanted;
  const failed = (caught: unknown) => toast.error(explain(caught));
  const open = (quoteId: string) =>
    void navigate({
      to: "/dashboard/workspace/$workspaceId/sales/quotes/$quoteId",
      params: { workspaceId, quoteId },
    });

  const download = async () => {
    if (downloading) return;
    setDownloading(true);
    const pending = toast.loading(t("sales:quotes.toast.pdf"));
    try {
      const file = await downloadQuotePdf(
        { workspaceId, quoteId: quote.id },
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
  const convert = () =>
    mutations.convert.mutate(orderKey.current, {
      onSuccess: (order) => {
        toast.success(
          t("sales:quotes.toast.converted", { number: order.number }),
        );
        if (!permissions.canReadSalesOrders()) return;
        void navigate({
          to: "/dashboard/workspace/$workspaceId/sales/orders/$orderId",
          params: { workspaceId, orderId: order.id },
        });
      },
      onError: (caught) => {
        orderKey.current = submissionKey();
        failed(caught);
      },
    });

  const actions: (RecordPageAction | false)[] = [
    mayUpdate && {
      id: "edit",
      label: t("sales:quotes.actions.edit"),
      icon: Pencil,
      onSelect: () => setStep("edit"),
    },
    can(quote, "share") && {
      id: "email",
      label: t("sales:quotes.actions.email"),
      icon: Mail,
      onSelect: () => setStep("email"),
    },
    !draft &&
      !over &&
      permissions.canSendSalesQuotes() && {
        id: "links",
        label: t("sales:quotes.actions.links"),
        icon: Link2,
        onSelect: () => setStep("links"),
      },
    can(quote, "lose") && {
      id: "lose",
      label: t("sales:quotes.actions.lose"),
      icon: ThumbsDown,
      onSelect: () => setStep("lose"),
    },
    {
      id: "pdf",
      label: t("sales:quotes.actions.pdf"),
      icon: FileDown,
      disabled: downloading,
      onSelect: () => void download(),
    },
    can(quote, "revise") && {
      id: "revise",
      label: t("sales:quotes.actions.revise"),
      icon: GitBranchPlus,
      onSelect: () => setStep("revise"),
    },
    can(quote, "copy") && {
      id: "copy",
      label: t("sales:quotes.actions.copy"),
      icon: Copy,
      onSelect: () => setStep("copy"),
    },
    can(quote, "cancel") && {
      id: "cancel",
      label: t("sales:quotes.actions.cancel"),
      icon: Ban,
      destructive: true,
      onSelect: () => setStep("cancel"),
    },
    can(quote, "delete") && {
      id: "delete",
      label: t("sales:quotes.actions.delete"),
      icon: Trash2,
      destructive: true,
      onSelect: () => setStep("delete"),
    },
  ];

  let primary: ReactNode = null;
  if (can(quote, "send")) {
    primary = (
      <RecordPrimaryAction
        icon={Send}
        label={t("sales:quotes.actions.send")}
        disabled={quote.lines.length === 0}
        onClick={() => setStep("send")}
      />
    );
  } else if (can(quote, "convert")) {
    primary = (
      <RecordPrimaryAction
        icon={ClipboardList}
        label={t("sales:quotes.actions.convert")}
        loading={mutations.convert.isPending}
        onClick={convert}
      />
    );
  } else if (can(quote, "accept")) {
    primary = (
      <RecordPrimaryAction
        icon={CheckCheck}
        label={t("sales:quotes.actions.accept")}
        variant="outline"
        onClick={() => setStep("accept")}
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
        title={quote.customer.name}
        number={nameOf(quote)}
        place={t("sales:title")}
        back={back}
        status={<QuoteStatusBadge status={quote.status} />}
        meta={
          <>
            <span>
              {t("sales:quotes.createdBy", {
                name: quote.createdBy?.name ?? t("sales:quotes.someone"),
                date: formatDateMedium(quote.createdAt, i18n.language),
              })}
            </span>
            <ValidUntil quote={quote} />
          </>
        }
        primaryAction={
          <>
            <RecordFavoriteButton
              workspaceId={workspaceId}
              recordType={QUOTE_RECORD}
              recordId={quote.id}
              name={`${nameOf(quote)} ${quote.customer.name}`}
              path={`sales/quotes/${quote.id}`}
            />
            {primary}
          </>
        }
        moreActions={actions.filter((action) => action !== false)}
        banner={
          <QuoteBanner
            workspaceId={workspaceId}
            quote={quote}
            onRevise={() => setStep("revise")}
          />
        }
        tabs={[
          {
            value: "quote",
            label: t("sales:quotes.views.quote"),
            icon: LayoutList,
          },
          ...(revised
            ? [
                {
                  value: "revisions",
                  label: t("sales:quotes.views.revisions"),
                  icon: GitBranchPlus,
                  badge: (
                    <span className="text-muted-foreground text-xs tabular-nums">
                      {quote.revisions.length}
                    </span>
                  ),
                },
              ]
            : []),
          {
            value: "files",
            label: t("sales:quotes.views.files"),
            icon: Paperclip,
          },
          {
            value: "history",
            label: t("sales:quotes.views.history"),
            icon: History,
          },
        ]}
        tab={view}
        onTabChange={(next) =>
          void navigate({
            to: "/dashboard/workspace/$workspaceId/sales/quotes/$quoteId",
            params: { workspaceId, quoteId: quote.id },
            search: next === "quote" ? {} : { view: next },
            replace: true,
          })
        }
        properties={<QuoteProperties workspaceId={workspaceId} quote={quote} />}
      >
        {view === "quote" && (
          <div className="flex min-w-0 flex-col gap-8">
            <QuoteLinesSection
              workspaceId={workspaceId}
              quote={quote}
              mutations={mutations}
            />
            <QuoteConfiguredLines workspaceId={workspaceId} quote={quote} />
            {note(
              "quote-terms-heading",
              t("sales:quotes.fields.terms"),
              quote.terms,
            )}
            {note(
              "quote-customer-notes-heading",
              t("sales:quotes.fields.customerNotes"),
              quote.customerNotes,
            )}
            {note(
              "quote-internal-notes-heading",
              t("sales:quotes.fields.internalNotes"),
              quote.internalNotes,
            )}
            <QuoteHelp
              workspaceId={workspaceId}
              quote={quote}
              mayUpdate={mayUpdate}
            />
            <RecordTasksPanel
              workspaceId={workspaceId}
              recordType={QUOTE_RECORD}
              recordId={quote.id}
              canEdit={mayUpdate}
              closed={over || isWon(quote.status)}
              defaultTaskTitle={nameOf(quote)}
            />
          </div>
        )}
        {view === "revisions" && (
          <QuoteRevisions workspaceId={workspaceId} quote={quote} />
        )}
        {view === "files" && (
          <CustomerFiles
            workspaceId={workspaceId}
            customerId={quote.customer.id}
            recordType={QUOTE_RECORD}
            recordId={quote.id}
            canEdit={mayUpdate}
          />
        )}
        {view === "history" && (
          <div className="flex min-w-0 flex-col gap-8">
            <RecordComments
              workspaceId={workspaceId}
              recordType={QUOTE_RECORD}
              recordId={quote.id}
            />
            <RecordHistory
              workspaceId={workspaceId}
              recordType={QUOTE_RECORD}
              recordId={quote.id}
              {...history}
            />
          </div>
        )}
      </RecordPageShell>
      <QuoteDialogs
        workspaceId={workspaceId}
        quote={quote}
        mutations={mutations}
        step={step}
        onStepChange={setStep}
        onOpenQuote={open}
      />
    </>
  );
}

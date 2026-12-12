import { useNavigate } from "@tanstack/react-router";
import {
  Copy,
  FileDown,
  FileQuestion,
  GitCompareArrows,
  History,
  Lock,
  LockOpen,
  Paperclip,
  Pencil,
  Send,
  Trash2,
  X,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import RecordTasksPanel from "@/components/app-record/record-tasks-panel";
import WorkspaceLayout from "@/components/common/workspace-layout";
import {
  ConfirmDelete,
  LoadError,
  RecordSkeleton,
} from "@/components/maintenance/maintenance-common";
import PageTitle from "@/components/page-title";
import { useRecordPdfDownload } from "@/components/pdf/download-pdf-button";
import { RecordFiles } from "@/components/record-page";
import {
  type RecordPageAction,
  RecordPageShell,
  RecordPrimaryAction,
} from "@/components/record-page/record-page-shell";
import { AppGate } from "@/components/workspace-apps/app-gate";
import type { CreatedOrders, Rfq } from "@/fetchers/purchasing/rfqs";
import { useRfq, useRfqMutations } from "@/hooks/queries/purchasing/use-rfqs";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import type { ModuleSearch } from "@/lib/module-search";
import { toast } from "@/lib/toast";
import { RfqFormDialog } from "./quote-forms";
import { QuoteHistory } from "./quote-parts";
import {
  ConfirmStep,
  QuotesBack,
  RFQ_RECORD,
  RfqStatusBadge,
  useDay,
  useQuoteError,
} from "./quote-ui";
import { RfqCompare } from "./rfq-compare";
import { RfqLines, RfqProperties, RfqSuppliers } from "./rfq-sections";
import { SendQuoteDialog } from "./send-quote-dialog";

const TABS = ["request", "compare", "files", "history"] as const;
type Tab = (typeof TABS)[number];

type PageProps = { workspaceId: string; rfqId: string; search: ModuleSearch };

/** One request for quote: what is needed, who was asked, what they answered. */
export function RfqPage(props: PageProps) {
  return (
    <AppGate workspaceId={props.workspaceId} appKey="purchasing">
      <RfqContent {...props} />
    </AppGate>
  );
}

/** Inside the gate, so nothing is fetched while Purchasing is off. */
function RfqContent({ workspaceId, rfqId, search }: PageProps) {
  const { t } = useTranslation();
  const rfq = useRfq(workspaceId, rfqId);
  if (rfq.data) {
    return <RfqView workspaceId={workspaceId} rfq={rfq.data} search={search} />;
  }
  return (
    <>
      <PageTitle title={t("purchasing:quotes.view.requests")} />
      <WorkspaceLayout
        title={t("purchasing:title")}
        back={<QuotesBack workspaceId={workspaceId} kind="requests" />}
      >
        {rfq.isPending ? (
          <RecordSkeleton />
        ) : (
          <LoadError onRetry={() => void rfq.refetch()} />
        )}
      </WorkspaceLayout>
    </>
  );
}

function RfqView({
  workspaceId,
  rfq,
  search,
}: {
  workspaceId: string;
  rfq: Rfq;
  search: ModuleSearch;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const day = useDay();
  const explain = useQuoteError();
  const { canCreateRfqs } = useWorkspacePermission();
  const actions = useRfqMutations(workspaceId, rfq.id);
  const pdf = useRecordPdfDownload({
    workspaceId,
    recordType: "rfq",
    recordId: rfq.id,
    document: "request",
  });
  const [editing, setEditing] = useState(false);
  const [sending, setSending] = useState(false);
  const [question, setQuestion] = useState<
    "close" | "cancel" | "delete" | null
  >(null);
  const may = (action: string) => rfq.allowedActions.includes(action);
  const tab: Tab = TABS.find((value) => value === search.view) ?? "request";
  const answered = rfq.suppliers.filter(
    ({ status }) => status !== "draft" && status !== "requested",
  ).length;
  const priced = rfq.suppliers.filter(({ submittedAt, status }) =>
    Boolean(submittedAt && status !== "declined"),
  ).length;

  const openRfq = (rfqId: string, view?: string) =>
    void navigate({
      to: "/dashboard/workspace/$workspaceId/purchasing/rfqs/$rfqId",
      params: { workspaceId, rfqId },
      search: view && view !== "request" ? { view } : {},
      replace: rfqId === rfq.id,
    });
  const openTab = (view: string) => openRfq(rfq.id, view);
  const fail = (caught: unknown) => toast.error(explain(caught));
  const ask = (next: typeof question) => (open: boolean) =>
    setQuestion(open ? next : null);

  const change = (action: "close" | "reopen" | "cancel") =>
    actions.action.mutate(action, {
      onSuccess: () => setQuestion(null),
      onError: fail,
    });
  const duplicate = () =>
    actions.duplicate.mutate(undefined, {
      onSuccess: (copy) => {
        toast.success(
          t("purchasing:quotes.toast.created", { number: copy.number }),
        );
        openRfq(copy.id);
      },
      onError: fail,
    });
  const remove = () =>
    actions.remove.mutate(undefined, {
      onSuccess: () => {
        toast.success(
          t("purchasing:quotes.toast.deleted", { number: rfq.number }),
        );
        void navigate({
          to: "/dashboard/workspace/$workspaceId/purchasing",
          params: { workspaceId },
          search: { tab: "quotes" },
        });
      },
      onError: fail,
    });
  const startSending = () => {
    if (rfq.lines.length === 0) {
      toast.error(t("purchasing:quotes.send.needLine"));
    } else if (rfq.suppliers.length === 0) {
      toast.error(t("purchasing:quotes.send.needSupplier"));
    } else {
      setSending(true);
    }
  };
  const openOrders = (orders: CreatedOrders["orders"]) => {
    const [first] = orders;
    if (first && orders.length === 1) {
      void navigate({
        to: "/dashboard/workspace/$workspaceId/purchasing/orders/$orderId",
        params: { workspaceId, orderId: first.id },
      });
    } else {
      openTab("request");
    }
  };

  const moreActions: RecordPageAction[] = [];
  if (rfq.canEdit) {
    moreActions.push({
      id: "edit",
      label: t("purchasing:quotes.actions.edit"),
      icon: Pencil,
      onSelect: () => setEditing(true),
    });
  }
  if (rfq.lines.length > 0) {
    moreActions.push({
      id: "pdf",
      label: pdf.label,
      icon: FileDown,
      disabled: pdf.busy,
      onSelect: () => void pdf.download(),
    });
  }
  if (canCreateRfqs()) {
    moreActions.push({
      id: "duplicate",
      label: t("purchasing:quotes.actions.duplicate"),
      icon: Copy,
      onSelect: duplicate,
    });
  }
  if (may("close")) {
    moreActions.push({
      id: "close",
      label: t("purchasing:quotes.actions.close"),
      icon: Lock,
      onSelect: () => setQuestion("close"),
    });
  }
  if (may("reopen")) {
    moreActions.push({
      id: "reopen",
      label: t("purchasing:quotes.actions.reopen"),
      icon: LockOpen,
      onSelect: () => change("reopen"),
    });
  }
  if (may("cancel")) {
    moreActions.push({
      id: "cancel",
      label: t("purchasing:quotes.actions.cancel"),
      icon: X,
      destructive: true,
      onSelect: () => setQuestion("cancel"),
    });
  }
  if (may("delete")) {
    moreActions.push({
      id: "delete",
      label: t("purchasing:quotes.actions.delete"),
      icon: Trash2,
      destructive: true,
      onSelect: () => setQuestion("delete"),
    });
  }

  return (
    <>
      <RecordPageShell
        title={rfq.title}
        number={rfq.number}
        place={t("purchasing:title")}
        back={<QuotesBack workspaceId={workspaceId} kind="requests" />}
        status={<RfqStatusBadge status={rfq.status} />}
        meta={
          rfq.status !== "draft" && (
            <>
              <span>
                {t("purchasing:quotes.list.answered", {
                  answered,
                  asked: rfq.suppliers.length,
                })}
              </span>
              {rfq.status === "sent" && rfq.dueDate && (
                <span>
                  {t("purchasing:quotes.list.due", { date: day(rfq.dueDate) })}
                </span>
              )}
            </>
          )
        }
        primaryAction={
          may("send") ? (
            <RecordPrimaryAction
              icon={Send}
              label={t("purchasing:quotes.actions.send")}
              onClick={startSending}
            />
          ) : rfq.status === "sent" && priced > 0 && tab !== "compare" ? (
            <RecordPrimaryAction
              icon={GitCompareArrows}
              label={t("purchasing:quotes.actions.compare")}
              onClick={() => openTab("compare")}
            />
          ) : undefined
        }
        moreActions={moreActions}
        tabs={[
          {
            value: "request",
            label: t("purchasing:quotes.tabs.request"),
            icon: FileQuestion,
          },
          {
            value: "compare",
            label: t("purchasing:quotes.tabs.compare"),
            icon: GitCompareArrows,
            badge:
              priced > 0 ? (
                <span className="text-muted-foreground tabular-nums">
                  {priced}
                </span>
              ) : undefined,
          },
          {
            value: "files",
            label: t("purchasing:quotes.tabs.files"),
            icon: Paperclip,
          },
          {
            value: "history",
            label: t("purchasing:quotes.tabs.history"),
            icon: History,
          },
        ]}
        tab={tab}
        onTabChange={openTab}
        properties={
          // The comparison needs the width.
          tab === "request" ? (
            <RfqProperties workspaceId={workspaceId} rfq={rfq} />
          ) : undefined
        }
      >
        {tab === "request" && (
          <div className="flex flex-col gap-8">
            <RfqLines workspaceId={workspaceId} rfq={rfq} />
            <RfqSuppliers workspaceId={workspaceId} rfq={rfq} />
            <RecordTasksPanel
              workspaceId={workspaceId}
              recordType={RFQ_RECORD}
              recordId={rfq.id}
              canEdit={rfq.canEdit}
              defaultTaskTitle={rfq.title}
              closed={rfq.status === "cancelled"}
            />
          </div>
        )}
        {tab === "compare" && (
          <RfqCompare
            workspaceId={workspaceId}
            rfq={rfq}
            onOrdered={openOrders}
          />
        )}
        {tab === "files" && (
          <RecordFiles
            workspaceId={workspaceId}
            recordType={RFQ_RECORD}
            recordId={rfq.id}
            canEdit={rfq.canEdit}
          />
        )}
        {tab === "history" && (
          <QuoteHistory
            workspaceId={workspaceId}
            recordType={RFQ_RECORD}
            recordId={rfq.id}
          />
        )}
      </RecordPageShell>

      <RfqFormDialog
        workspaceId={workspaceId}
        rfq={rfq}
        open={editing}
        onOpenChange={setEditing}
      />
      <SendQuoteDialog
        number={rfq.number}
        description={t("purchasing:quotes.send.description", {
          count: rfq.suppliers.length,
        })}
        recipients={rfq.suppliers.map((row) => ({
          id: row.quoteId,
          name: row.supplier.name,
          email: row.email,
        }))}
        send={(email) => actions.send.mutateAsync(email)}
        open={sending}
        onOpenChange={setSending}
      />
      <ConfirmStep
        title={t("purchasing:quotes.confirm.closeTitle")}
        description={t("purchasing:quotes.confirm.closeDescription")}
        action={t("purchasing:quotes.actions.close")}
        open={question === "close"}
        onOpenChange={ask("close")}
        onConfirm={() => change("close")}
        pending={actions.action.isPending}
      />
      <ConfirmStep
        title={t("purchasing:quotes.confirm.cancelTitle")}
        description={t("purchasing:quotes.confirm.cancelDescription")}
        action={t("purchasing:quotes.actions.cancel")}
        destructive
        open={question === "cancel"}
        onOpenChange={ask("cancel")}
        onConfirm={() => change("cancel")}
        pending={actions.action.isPending}
      />
      <ConfirmDelete
        name={rfq.number}
        description={t("purchasing:quotes.confirm.deleteRequestDescription")}
        open={question === "delete"}
        onOpenChange={ask("delete")}
        pending={actions.remove.isPending}
        onConfirm={remove}
      />
    </>
  );
}

import { Link, useNavigate } from "@tanstack/react-router";
import {
  CircleCheck,
  FileDown,
  FileMinus,
  History,
  Mail,
  PackageOpen,
  PackagePlus,
  Paperclip,
  Pencil,
  RotateCcw,
  SearchX,
  Stamp,
  Trash2,
  Undo2,
  XCircle,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { PreflightDialog } from "@/components/app-record/preflight-dialog";
import RecordFavoriteButton from "@/components/app-record/record-favorite-button";
import RecordHistory from "@/components/app-record/record-history";
import RecordTasksPanel from "@/components/app-record/record-tasks-panel";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import Layout from "@/components/common/layout";
import { CustomerFiles } from "@/components/customers/customer-files";
import { useAskedSave } from "@/components/customers/customer-ui";
import {
  ConfirmDelete,
  EmptyState,
  LoadError,
  RecordSkeleton,
} from "@/components/maintenance/maintenance-common";
import PageTitle from "@/components/page-title";
import { useRecordPdfDownload } from "@/components/pdf/download-pdf-button";
import { RecordPdfEmailDialog } from "@/components/pdf/record-pdf-email-dialog";
import { RecordNcrs } from "@/components/quality/record-ncrs";
import { RecordComments } from "@/components/record-page/record-comments";
import {
  type RecordPageAction,
  RecordPageShell,
  RecordPrimaryAction,
} from "@/components/record-page/record-page-shell";
import { AppGate } from "@/components/workspace-apps/app-gate";
import type { ReturnDetail, ReturnLine } from "@/fetchers/service/returns";
import { useReturnDocument } from "@/hooks/mutations/service/use-contract-mutations";
import { useReturnMutations } from "@/hooks/mutations/service/use-return-mutations";
import { useReturn } from "@/hooks/queries/service/use-returns";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { HttpError } from "@/lib/http-error";
import type { ModuleSearch } from "@/lib/module-search";
import { toast } from "@/lib/toast";
import { ReturnFormDialog } from "./return-form-dialog";
import { useReturnHistory } from "./return-history";
import { ReturnReceiveDialog } from "./return-receive-dialog";
import {
  ReturnDocuments,
  ReturnLines,
  ReturnNotes,
  ReturnProperties,
} from "./return-sections";
import {
  CancelReturnDialog,
  DecideLineDialog,
  SendBackDialog,
} from "./return-step-dialogs";
import {
  RETURN_RECORD,
  ReturnStatusBadge,
  returnAllows,
  useDescribeReturnProblem,
  useReturnError,
} from "./return-ui";

const VIEWS = ["return", "files", "history"] as const;
type View = (typeof VIEWS)[number];

type ServiceReturnPageProps = {
  workspaceId: string;
  returnId: string;
  search: ModuleSearch;
};

/** One customer return: what comes back and what happens with it. */
export function ServiceReturnPage(props: ServiceReturnPageProps) {
  const { t } = useTranslation();
  return (
    <AppGate workspaceId={props.workspaceId} appKey="service">
      <PageTitle title={t("service:tabs.returns")} />
      <ReturnLoader {...props} />
    </AppGate>
  );
}

/** Inside the gate, so nothing is fetched while Service is off. */
function ReturnLoader({
  workspaceId,
  returnId,
  search,
}: ServiceReturnPageProps) {
  const { t } = useTranslation();
  const row = useReturn(workspaceId, returnId);
  const missing =
    row.error instanceof HttpError &&
    (row.error.status === 404 || row.error.status === 403);
  const back = (
    <TopBarBack
      label={t("service:returns.page.back")}
      link={
        <Link
          to="/dashboard/workspace/$workspaceId/service"
          params={{ workspaceId }}
          search={{ tab: "returns" }}
        />
      }
    />
  );
  if (row.data && !missing) {
    return (
      <ReturnView
        key={row.data.id}
        workspaceId={workspaceId}
        row={row.data}
        back={back}
        search={search}
      />
    );
  }
  return (
    <Layout>
      <Layout.TopBar title={t("service:tabs.returns")} back={back} />
      <Layout.Content>
        {row.isPending ? (
          <RecordSkeleton />
        ) : missing ? (
          <EmptyState
            icon={<SearchX aria-hidden />}
            title={t("service:returns.page.notFoundTitle")}
            description={t("service:returns.page.notFoundDescription")}
          />
        ) : (
          <LoadError onRetry={() => void row.refetch()} />
        )}
      </Layout.Content>
    </Layout>
  );
}

type Step = "edit" | "receive" | "cancel" | "delete";

function ReturnView({
  workspaceId,
  row,
  back,
  search,
}: {
  workspaceId: string;
  row: ReturnDetail;
  back: ReactNode;
  search: ModuleSearch;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { canUpdateServiceReturns, canCreateServiceJobs, canMoveStock } =
    useWorkspacePermission();
  const mutations = useReturnMutations(workspaceId, row.id);
  const salesDocument = useReturnDocument(workspaceId, row.id);
  const history = useReturnHistory();
  const describe = useDescribeReturnProblem();
  const explain = useReturnError();
  const slip = useRecordPdfDownload({
    workspaceId,
    recordType: RETURN_RECORD,
    recordId: row.id,
    document: "return-slip",
  });
  const [step, setStep] = useState<Step | null>(null);
  const [deciding, setDeciding] = useState<ReturnLine | null>(null);
  const [sending, setSending] = useState<ReturnLine | null>(null);
  const [emailing, setEmailing] = useState(false);
  const failed = (caught: unknown) => toast.error(explain(caught));
  const asked = useAskedSave<ReturnDetail>(failed);
  const view: View = VIEWS.find((value) => value === search.view) ?? "return";
  const dialog = (name: Step) => ({
    open: step === name,
    onOpenChange: (open: boolean) => setStep(open ? name : null),
  });

  const authorize = () =>
    void asked.save(async (acknowledgedWarnings) => {
      const saved = await mutations.authorize.mutateAsync({
        acknowledgedWarnings,
      });
      toast.success(
        t("service:returns.toast.authorized", { number: row.number }),
      );
      return saved;
    });
  const go = (next: "revise" | "close" | "reopen", said: string) =>
    mutations.step.mutate(next, {
      onSuccess: () => toast.success(said),
      onError: failed,
    });
  const close = () => go("close", t("service:returns.toast.closed"));
  const makeDocument = (kind: "credit-note" | "replacement-order") =>
    salesDocument.mutate(kind, {
      onSuccess: (made) =>
        toast.success(
          kind === "credit-note"
            ? t("service:returns.toast.creditNoteMade", { number: made.number })
            : t("service:returns.toast.replacementOrderMade", {
                number: made.number,
              }),
        ),
      onError: failed,
    });
  const receiveAction = {
    id: "receive",
    label: t("service:returns.actions.receive"),
    icon: PackageOpen,
    onSelect: () => setStep("receive"),
  };
  const canClose = returnAllows(row, "close");
  // Goods come in on hold (stock:move with Inventory on) or go to repair.
  const canReceive =
    returnAllows(row, "receive") &&
    (!row.inventoryOn || canMoveStock() || canCreateServiceJobs());

  let primary: ReactNode = null;
  if (returnAllows(row, "authorize")) {
    primary = (
      <RecordPrimaryAction
        icon={Stamp}
        label={t("service:returns.actions.authorize")}
        disabled={row.lines.length === 0}
        loading={mutations.authorize.isPending}
        onClick={authorize}
      />
    );
  } else if (canClose) {
    primary = (
      <RecordPrimaryAction
        icon={CircleCheck}
        label={t("service:returns.actions.close")}
        loading={mutations.step.isPending}
        onClick={close}
      />
    );
  } else if (canReceive) {
    primary = (
      <RecordPrimaryAction
        icon={PackageOpen}
        label={receiveAction.label}
        variant={row.status === "authorized" ? "default" : "outline"}
        onClick={receiveAction.onSelect}
      />
    );
  }

  const actions: (RecordPageAction | false)[] = [
    canClose && canReceive && receiveAction,
    row.salesActions.includes("credit_note") && {
      id: "credit-note",
      label: t("service:returns.actions.creditNote"),
      icon: FileMinus,
      disabled: salesDocument.isPending,
      onSelect: () => makeDocument("credit-note"),
    },
    row.salesActions.includes("replacement_order") && {
      id: "replacement-order",
      label: t("service:returns.actions.replacementOrder"),
      icon: PackagePlus,
      disabled: salesDocument.isPending,
      onSelect: () => makeDocument("replacement-order"),
    },
    returnAllows(row, "update") && {
      id: "edit",
      label: t("service:returns.actions.edit"),
      icon: Pencil,
      onSelect: () => setStep("edit"),
    },
    {
      id: "slip",
      label: slip.label,
      icon: FileDown,
      onSelect: () => void slip.download(),
      disabled: slip.busy,
    },
    canUpdateServiceReturns() && {
      id: "email-slip",
      label: t("service:returns.actions.emailSlip"),
      icon: Mail,
      onSelect: () => setEmailing(true),
    },
    returnAllows(row, "revise") && {
      id: "revise",
      label: t("service:returns.actions.revise"),
      icon: Undo2,
      onSelect: () => go("revise", t("service:returns.toast.revised")),
    },
    returnAllows(row, "reopen") && {
      id: "reopen",
      label: t("service:returns.actions.reopen"),
      icon: RotateCcw,
      onSelect: () => go("reopen", t("service:returns.toast.reopened")),
    },
    returnAllows(row, "cancel") && {
      id: "cancel",
      label: t("service:returns.actions.cancel"),
      icon: XCircle,
      destructive: true,
      onSelect: () => setStep("cancel"),
    },
    returnAllows(row, "delete") && {
      id: "delete",
      label: t("service:returns.actions.delete"),
      icon: Trash2,
      destructive: true,
      onSelect: () => setStep("delete"),
    },
  ];

  return (
    <>
      <RecordPageShell
        title={row.customer.name}
        number={row.number}
        place={t("service:title")}
        back={back}
        status={<ReturnStatusBadge status={row.status} />}
        meta={row.reference && <span>{row.reference}</span>}
        primaryAction={
          <>
            <RecordFavoriteButton
              workspaceId={workspaceId}
              recordType={RETURN_RECORD}
              recordId={row.id}
              name={`${row.number} ${row.customer.name}`}
              path={`service/returns/${row.id}`}
            />
            {primary}
          </>
        }
        moreActions={actions.filter((action) => action !== false)}
        tabs={[
          {
            value: "return",
            label: t("service:returns.page.views.return"),
            icon: Undo2,
          },
          {
            value: "files",
            label: t("service:returns.page.views.files"),
            icon: Paperclip,
          },
          {
            value: "history",
            label: t("service:returns.page.views.history"),
            icon: History,
          },
        ]}
        tab={view}
        onTabChange={(next) =>
          void navigate({
            to: "/dashboard/workspace/$workspaceId/service/returns/$returnId",
            params: { workspaceId, returnId: row.id },
            search: next === "return" ? {} : { view: next },
            replace: true,
          })
        }
        properties={<ReturnProperties workspaceId={workspaceId} row={row} />}
      >
        {view === "return" && (
          <div className="flex min-w-0 flex-col gap-8">
            <ReturnLines
              workspaceId={workspaceId}
              row={row}
              undoing={
                mutations.undo.isPending ? mutations.undo.variables : null
              }
              onDecide={setDeciding}
              onSendBack={setSending}
              onUndo={(line) =>
                mutations.undo.mutate(line.id, {
                  onSuccess: () =>
                    toast.success(t("service:returns.toast.undone")),
                  onError: failed,
                })
              }
            />
            <ReturnDocuments workspaceId={workspaceId} row={row} />
            <ReturnNotes row={row} />
            <RecordNcrs
              workspaceId={workspaceId}
              recordType="service_return"
              recordId={row.id}
              defaults={{
                title: `${row.number}: ${row.lines[0]?.description ?? row.customer.name}`,
                description: row.lines[0]?.reason ?? "",
                source: "customer",
                itemId: row.lines[0]?.item?.id,
                itemName: row.lines[0]?.item?.name,
                quantity: row.lines[0]?.quantity,
              }}
            />
            <RecordTasksPanel
              workspaceId={workspaceId}
              recordType={RETURN_RECORD}
              recordId={row.id}
              canEdit={canUpdateServiceReturns()}
              defaultTaskTitle={`${row.number} ${row.customer.name}`}
            />
            <RecordComments
              workspaceId={workspaceId}
              recordType={RETURN_RECORD}
              recordId={row.id}
            />
          </div>
        )}
        {view === "files" && (
          <CustomerFiles
            workspaceId={workspaceId}
            customerId={row.customer.id}
            recordType={RETURN_RECORD}
            recordId={row.id}
            canEdit={canUpdateServiceReturns()}
          />
        )}
        {view === "history" && (
          <RecordHistory
            workspaceId={workspaceId}
            recordType={RETURN_RECORD}
            recordId={row.id}
            {...history}
          />
        )}
      </RecordPageShell>
      <RecordPdfEmailDialog
        pdf={{
          workspaceId,
          recordType: RETURN_RECORD,
          recordId: row.id,
          document: "return-slip",
        }}
        documentName={t("service:returns.pdf.title")}
        open={emailing}
        onOpenChange={setEmailing}
      />

      <ReturnFormDialog
        workspaceId={workspaceId}
        row={row}
        {...dialog("edit")}
      />
      <ReturnReceiveDialog
        workspaceId={workspaceId}
        row={row}
        receive={mutations.receive}
        {...dialog("receive")}
      />
      <DecideLineDialog
        workspaceId={workspaceId}
        row={row}
        line={deciding}
        decide={mutations.decide}
        onClose={() => setDeciding(null)}
      />
      <SendBackDialog
        line={sending}
        sendBack={mutations.sendBack}
        onClose={() => setSending(null)}
      />
      <CancelReturnDialog
        row={row}
        cancel={mutations.cancel}
        {...dialog("cancel")}
      />
      <ConfirmDelete
        name={row.number}
        description={t("service:returns.page.deleteDescription")}
        pending={mutations.remove.isPending}
        onConfirm={() =>
          mutations.remove.mutate(undefined, {
            onSuccess: () =>
              void navigate({
                to: "/dashboard/workspace/$workspaceId/service",
                params: { workspaceId },
                search: { tab: "returns" },
              }),
            onError: failed,
          })
        }
        {...dialog("delete")}
      />
      <PreflightDialog {...asked.dialogProps} describe={describe} />
    </>
  );
}

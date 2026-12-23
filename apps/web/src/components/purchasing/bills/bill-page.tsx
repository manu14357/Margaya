import { Link, useNavigate } from "@tanstack/react-router";
import {
  Ban,
  CalendarCheck,
  CalendarX,
  CheckCheck,
  FileX,
  History,
  LayoutList,
  Paperclip,
  Pencil,
  ScanSearch,
  ShieldAlert,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import RecordFavoriteButton from "@/components/app-record/record-favorite-button";
import RecordHistory from "@/components/app-record/record-history";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import Layout from "@/components/common/layout";
import {
  EmptyState,
  LoadError,
  PropertyPanel,
  PropertyRow,
  RecordSection,
  RecordSkeleton,
} from "@/components/maintenance/maintenance-common";
import PageTitle from "@/components/page-title";
import { RecordComments } from "@/components/record-page/record-comments";
import { RecordFiles } from "@/components/record-page/record-files";
import {
  type RecordPageAction,
  RecordPageShell,
  RecordPrimaryAction,
} from "@/components/record-page/record-page-shell";
import { RecordSignatures } from "@/components/signatures/record-signatures";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { AppGate } from "@/components/workspace-apps/app-gate";
import type { Bill } from "@/fetchers/finance/bills";
import {
  BILL_RECORD,
  useBillMutations,
} from "@/hooks/mutations/finance/use-bill-mutations";
import { useBill } from "@/hooks/queries/finance/use-bills";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDateMedium } from "@/lib/format";
import { HttpError } from "@/lib/http-error";
import type { ModuleSearch } from "@/lib/module-search";
import { toast } from "@/lib/toast";
import { Money } from "../price";
import { trimZeros, useDay } from "../quote-ui";
import { supplierLink } from "../supplier-ui";
import { BillDialogs, type BillStep } from "./bill-dialogs";
import { useBillHistory } from "./bill-history";
import { BillLinesSection } from "./bill-lines";
import { BillStatusBadge, useBillError } from "./bill-ui";

const VIEWS = ["bill", "files", "history"] as const;
type View = (typeof VIEWS)[number];

/** One supplier bill: lines, match, approval, paid date, files, history. */
export function BillPage({
  workspaceId,
  billId,
  search,
}: {
  workspaceId: string;
  billId: string;
  search: ModuleSearch;
}) {
  const { t } = useTranslation();
  return (
    <AppGate workspaceId={workspaceId} appKey="purchasing">
      <PageTitle title={t("purchasing:bills.title")} />
      <BillLoader workspaceId={workspaceId} billId={billId} search={search} />
    </AppGate>
  );
}

function BillLoader({
  workspaceId,
  billId,
  search,
}: {
  workspaceId: string;
  billId: string;
  search: ModuleSearch;
}) {
  const { t } = useTranslation();
  const { canReadSupplierBills, isCheckingPermissions } =
    useWorkspacePermission();
  const bill = useBill(
    workspaceId,
    !isCheckingPermissions && canReadSupplierBills() ? billId : "",
  );
  const missing =
    bill.error instanceof HttpError &&
    (bill.error.status === 404 || bill.error.status === 403);
  const back = (
    <TopBarBack
      label={t("purchasing:bills.back")}
      link={
        <Link
          to="/dashboard/workspace/$workspaceId/purchasing"
          params={{ workspaceId }}
          search={{ tab: "bills" }}
        />
      }
    />
  );
  if (bill.data && !missing) {
    return (
      <BillView
        key={bill.data.id}
        workspaceId={workspaceId}
        bill={bill.data}
        back={back}
        search={search}
      />
    );
  }
  const noAccess = !isCheckingPermissions && !canReadSupplierBills();
  return (
    <Layout>
      <Layout.TopBar title={t("purchasing:bills.title")} back={back} />
      <Layout.Content>
        {noAccess ? (
          <EmptyState
            icon={<ShieldAlert aria-hidden />}
            title={t("purchasing:bills.noAccessTitle")}
            description={t("purchasing:bills.noAccessDescription")}
          />
        ) : bill.isPending ? (
          <RecordSkeleton />
        ) : missing ? (
          <EmptyState
            icon={<FileX aria-hidden />}
            title={t("purchasing:bills.notFoundTitle")}
            description={t("purchasing:bills.notFoundDescription")}
          />
        ) : (
          <LoadError onRetry={() => void bill.refetch()} />
        )}
      </Layout.Content>
    </Layout>
  );
}

function BillView({
  workspaceId,
  bill,
  back,
  search,
}: {
  workspaceId: string;
  bill: Bill;
  back: ReactNode;
  search: ModuleSearch;
}) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const permissions = useWorkspacePermission();
  const mutations = useBillMutations(workspaceId, bill.id);
  const explain = useBillError();
  const history = useBillHistory();
  const [step, setStep] = useState<BillStep | null>(null);
  const view: View = VIEWS.find((value) => value === search.view) ?? "bill";

  const mayUpdate = permissions.canUpdateSupplierBills();
  const mayApprove = permissions.canApproveSupplierBills();
  const editable =
    mayUpdate && (bill.status === "draft" || bill.status === "matched");
  const mismatch = bill.matchResult === "mismatch";
  const match = () =>
    mutations.match.mutate(undefined, {
      onSuccess: (saved) =>
        saved.matchResult === "ok"
          ? toast.success(t("purchasing:bills.toast.matched"))
          : toast.warning(t("purchasing:bills.toast.mismatch")),
      onError: (caught) => toast.error(explain(caught)),
    });
  const clearPaid = () =>
    mutations.paid.mutate(null, {
      onSuccess: () => toast.success(t("purchasing:bills.toast.paidCleared")),
      onError: (caught) => toast.error(explain(caught)),
    });

  const actions: (RecordPageAction | false)[] = [
    editable && {
      id: "edit",
      label: t("purchasing:bills.actions.edit"),
      icon: Pencil,
      onSelect: () => setStep("edit"),
    },
    editable &&
      bill.status === "matched" && {
        id: "rematch",
        label: t("purchasing:bills.actions.matchAgain"),
        icon: ScanSearch,
        disabled: mutations.match.isPending,
        onSelect: match,
      },
    bill.status === "approved" &&
      mayUpdate &&
      bill.paidOn !== null && {
        id: "paid-change",
        label: t("purchasing:bills.actions.changePaid"),
        icon: CalendarCheck,
        onSelect: () => setStep("paid"),
      },
    bill.status === "approved" &&
      mayUpdate &&
      bill.paidOn !== null && {
        id: "paid-clear",
        label: t("purchasing:bills.actions.clearPaid"),
        icon: CalendarX,
        disabled: mutations.paid.isPending,
        onSelect: clearPaid,
      },
    bill.status !== "void" &&
      !bill.paidOn &&
      permissions.canVoidSupplierBills() && {
        id: "void",
        label: t("purchasing:bills.actions.void"),
        icon: Ban,
        destructive: true,
        onSelect: () => setStep("void"),
      },
  ];

  let primary: ReactNode = null;
  if (bill.status === "draft" && mayUpdate) {
    primary = (
      <RecordPrimaryAction
        icon={ScanSearch}
        label={t("purchasing:bills.actions.match")}
        disabled={bill.lines.length === 0 || mutations.match.isPending}
        onClick={match}
      />
    );
  } else if (bill.status === "matched" && mayApprove) {
    primary = (
      <RecordPrimaryAction
        icon={CheckCheck}
        label={
          mismatch
            ? t("purchasing:bills.actions.approveAnyway")
            : t("purchasing:bills.actions.approve")
        }
        variant={mismatch ? "outline" : undefined}
        // The banner says why.
        disabled={bill.ownBill}
        onClick={() => setStep("approve")}
      />
    );
  } else if (bill.status === "approved" && !bill.paidOn && mayUpdate) {
    primary = (
      <RecordPrimaryAction
        icon={CalendarCheck}
        label={t("purchasing:bills.actions.markPaid")}
        onClick={() => setStep("paid")}
      />
    );
  }

  return (
    <>
      <RecordPageShell
        title={bill.supplierName}
        number={bill.number}
        place={t("purchasing:title")}
        back={back}
        status={<BillStatusBadge bill={bill} />}
        meta={
          <span>
            {t("purchasing:bills.createdBy", {
              name: bill.createdByName ?? t("purchasing:orders.someone"),
              date: formatDateMedium(bill.createdAt, i18n.language),
            })}
          </span>
        }
        primaryAction={
          <>
            <RecordFavoriteButton
              workspaceId={workspaceId}
              recordType={BILL_RECORD}
              recordId={bill.id}
              name={`${bill.number} ${bill.supplierName}`}
              path={`purchasing/bills/${bill.id}`}
            />
            {primary}
          </>
        }
        moreActions={actions.filter((action) => action !== false)}
        banner={<BillBanner bill={bill} mayApprove={mayApprove} />}
        tabs={[
          {
            value: "bill",
            label: t("purchasing:bills.views.bill"),
            icon: LayoutList,
          },
          {
            value: "files",
            label: t("purchasing:bills.views.files"),
            icon: Paperclip,
          },
          {
            value: "history",
            label: t("purchasing:bills.views.history"),
            icon: History,
          },
        ]}
        tab={view}
        onTabChange={(next) =>
          void navigate({
            to: "/dashboard/workspace/$workspaceId/purchasing/bills/$billId",
            params: { workspaceId, billId: bill.id },
            search: next === "bill" ? {} : { view: next },
            replace: true,
          })
        }
        properties={<BillProperties workspaceId={workspaceId} bill={bill} />}
      >
        {view === "bill" && (
          <div className="flex min-w-0 flex-col gap-8">
            <BillLinesSection
              workspaceId={workspaceId}
              bill={bill}
              editable={editable}
              mutations={mutations}
            />
            {bill.notes && (
              <RecordSection
                id="bill-notes-heading"
                title={t("purchasing:bills.fields.notes")}
              >
                <p className="whitespace-pre-line break-words text-sm">
                  {bill.notes}
                </p>
              </RecordSection>
            )}
          </div>
        )}
        {view === "files" && (
          <RecordFiles
            workspaceId={workspaceId}
            recordType={BILL_RECORD}
            recordId={bill.id}
            canEdit={mayUpdate && bill.status !== "void"}
          />
        )}
        {view === "history" && (
          <div className="flex min-w-0 flex-col gap-8">
            <RecordSignatures
              workspaceId={workspaceId}
              recordType={BILL_RECORD}
              recordId={bill.id}
            />
            <RecordComments
              workspaceId={workspaceId}
              recordType={BILL_RECORD}
              recordId={bill.id}
            />
            <RecordHistory
              workspaceId={workspaceId}
              recordType={BILL_RECORD}
              recordId={bill.id}
              {...history}
            />
          </div>
        )}
      </RecordPageShell>
      <BillDialogs
        workspaceId={workspaceId}
        bill={bill}
        mutations={mutations}
        step={step}
        onStepChange={setStep}
      />
    </>
  );
}

/** What the bill's state asks for: a mismatch, an override, a void. */
function BillBanner({ bill, mayApprove }: { bill: Bill; mayApprove: boolean }) {
  const { t } = useTranslation();
  const ownBill = mayApprove && bill.ownBill;
  if (bill.status === "void") {
    return (
      <Alert variant="error">
        <Ban aria-hidden />
        <AlertTitle>{t("purchasing:bills.banner.voidTitle")}</AlertTitle>
        <AlertDescription>
          {t("purchasing:bills.banner.voidDescription", {
            name: bill.voidedByName ?? t("purchasing:orders.someone"),
            reason: bill.voidReason ?? "",
          })}
        </AlertDescription>
      </Alert>
    );
  }
  if (bill.status === "approved" && bill.overrideReason) {
    return (
      <Alert variant="warning">
        <ShieldAlert aria-hidden />
        <AlertTitle>{t("purchasing:bills.banner.overrideTitle")}</AlertTitle>
        <AlertDescription>
          {t("purchasing:bills.banner.overrideDescription", {
            name: bill.overrideByName ?? t("purchasing:orders.someone"),
            reason: bill.overrideReason,
          })}
        </AlertDescription>
      </Alert>
    );
  }
  if (bill.status === "matched" && bill.matchResult === "mismatch") {
    return (
      <Alert variant="warning">
        <ShieldAlert aria-hidden />
        <AlertTitle>{t("purchasing:bills.banner.mismatchTitle")}</AlertTitle>
        <AlertDescription>
          {ownBill
            ? t("purchasing:bills.banner.mismatchOwnDescription")
            : t("purchasing:bills.banner.mismatchDescription")}
        </AlertDescription>
      </Alert>
    );
  }
  if (bill.status === "matched" && ownBill) {
    return (
      <Alert variant="info">
        <CheckCheck aria-hidden />
        <AlertDescription>
          {t("purchasing:bills.banner.ownDescription")}
        </AlertDescription>
      </Alert>
    );
  }
  if (bill.status === "draft" && bill.lines.length > 0) {
    return (
      <Alert variant="info">
        <ScanSearch aria-hidden />
        <AlertDescription>
          {t("purchasing:bills.banner.draftDescription")}
        </AlertDescription>
      </Alert>
    );
  }
  return null;
}

function BillProperties({
  workspaceId,
  bill,
}: {
  workspaceId: string;
  bill: Bill;
}) {
  const { t, i18n } = useTranslation();
  const day = useDay();
  const { canReadSuppliers } = useWorkspacePermission();
  const row = (label: string, value: ReactNode) =>
    value ? <PropertyRow label={label}>{value}</PropertyRow> : null;
  const foreign = bill.currency !== bill.companyCurrency;
  return (
    <PropertyPanel title={t("purchasing:bills.details")}>
      {row(
        t("purchasing:bills.fields.supplier"),
        <span className="min-w-0 break-words [&_a]:underline-offset-4 hover:[&_a]:underline">
          {canReadSuppliers()
            ? supplierLink(workspaceId, bill.supplierId, bill.supplierName)
            : bill.supplierName}
        </span>,
      )}
      {row(
        t("purchasing:bills.fields.supplierReference"),
        bill.supplierReference,
      )}
      {row(t("purchasing:bills.fields.billDate"), day(bill.billDate))}
      {row(
        t("purchasing:bills.fields.dueDate"),
        bill.dueDate && day(bill.dueDate),
      )}
      {row(t("purchasing:bills.fields.currency"), bill.currency)}
      {foreign &&
        row(
          t("purchasing:bills.fields.exchangeRate"),
          bill.exchangeRate
            ? t("purchasing:bills.fields.rateValue", {
                currency: bill.currency,
                rate: trimZeros(bill.exchangeRate),
                company: bill.companyCurrency,
              })
            : t("purchasing:bills.fields.noRate"),
        )}
      {row(
        t("purchasing:bills.fields.total"),
        <Money value={bill.total} currency={bill.currency} />,
      )}
      {row(
        t("purchasing:bills.fields.matched"),
        bill.matchedAt && formatDateMedium(bill.matchedAt, i18n.language),
      )}
      {row(
        t("purchasing:bills.fields.approved"),
        bill.approvedAt &&
          t("purchasing:bills.fields.byOn", {
            name: bill.approvedByName ?? t("purchasing:orders.someone"),
            date: formatDateMedium(bill.approvedAt, i18n.language),
          }),
      )}
      {row(
        t("purchasing:bills.fields.paidOn"),
        bill.paidOn &&
          t("purchasing:bills.fields.byOn", {
            name: bill.paidMarkedByName ?? t("purchasing:orders.someone"),
            date: day(bill.paidOn),
          }),
      )}
    </PropertyPanel>
  );
}

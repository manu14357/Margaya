import { Link, useNavigate } from "@tanstack/react-router";
import {
  Ban,
  CalendarPlus,
  FileSignature,
  History,
  Pencil,
  ReceiptText,
  RotateCcw,
  SearchX,
  Trash2,
} from "lucide-react";
import { type ReactNode, useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import RecordFavoriteButton from "@/components/app-record/record-favorite-button";
import RecordHistory from "@/components/app-record/record-history";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import Layout from "@/components/common/layout";
import { CustomerLink } from "@/components/customers/customer-parts";
import {
  ConfirmDelete,
  EmptyState,
  errorText,
  LoadError,
  MetaLine,
  PropertyPanel,
  PropertyRow,
  RecordSection,
  RecordSkeleton,
  SectionEmpty,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import PageTitle from "@/components/page-title";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { useDay } from "@/components/purchasing/quote-ui";
import { FormField, TEXT_LINK } from "@/components/purchasing/supplier-ui";
import {
  type RecordPageAction,
  RecordPageShell,
  RecordPrimaryAction,
} from "@/components/record-page/record-page-shell";
import { invoiceLink, useInvoiceApp } from "@/components/sales/invoice-ui";
import { SalesMoney } from "@/components/sales/money";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { AppGate } from "@/components/workspace-apps/app-gate";
import type {
  ContractAction,
  ContractDetail,
} from "@/fetchers/service/contracts";
import type { ServiceJobStatus } from "@/fetchers/service/jobs";
import { useContractMutations } from "@/hooks/mutations/service/use-contract-mutations";
import { useContract } from "@/hooks/queries/service/use-contracts";
import { formatDateMedium } from "@/lib/format";
import { HttpError } from "@/lib/http-error";
import type { ModuleSearch } from "@/lib/module-search";
import { toast } from "@/lib/toast";
import { ContractFormDialog } from "./contract-form-dialog";
import { useContractHistory } from "./contract-history";
import {
  CONTRACT_RECORD,
  ContractStateBadge,
  isPastAllowance,
  useBillingLabels,
  useFeeFrequencyLabels,
  useUseText,
} from "./contract-ui";
import { ServiceJobStatusBadge } from "./status";
import { jobLink } from "./unit-ui";

const VIEWS = ["contract", "history"] as const;
type View = (typeof VIEWS)[number];

type ServiceContractPageProps = {
  workspaceId: string;
  contractId: string;
  search: ModuleSearch;
};

const allows = (contract: ContractDetail, action: ContractAction) =>
  contract.allowedActions.includes(action);

/** One service contract: what it covers, what is used, and its jobs. */
export function ServiceContractPage(props: ServiceContractPageProps) {
  const { t } = useTranslation();
  return (
    <AppGate workspaceId={props.workspaceId} appKey="service">
      <PageTitle title={t("service:tabs.contracts")} />
      <ContractLoader {...props} />
    </AppGate>
  );
}

function ContractLoader({
  workspaceId,
  contractId,
  search,
}: ServiceContractPageProps) {
  const { t } = useTranslation();
  const contract = useContract(workspaceId, contractId);
  const missing =
    contract.error instanceof HttpError &&
    (contract.error.status === 404 || contract.error.status === 403);
  const back = (
    <TopBarBack
      label={t("service:contracts.page.back")}
      link={
        <Link
          to="/dashboard/workspace/$workspaceId/service"
          params={{ workspaceId }}
          search={{ tab: "contracts" }}
        />
      }
    />
  );
  if (contract.data && !missing) {
    return (
      <ContractView
        key={contract.data.id}
        workspaceId={workspaceId}
        contract={contract.data}
        back={back}
        search={search}
      />
    );
  }
  return (
    <Layout>
      <Layout.TopBar title={t("service:tabs.contracts")} back={back} />
      <Layout.Content>
        {contract.isPending ? (
          <RecordSkeleton />
        ) : missing ? (
          <EmptyState
            icon={<SearchX aria-hidden />}
            title={t("service:contracts.page.notFoundTitle")}
            description={t("service:contracts.page.notFoundDescription")}
          />
        ) : (
          <LoadError onRetry={() => void contract.refetch()} />
        )}
      </Layout.Content>
    </Layout>
  );
}

type Step = "edit" | "renew" | "cancel" | "delete";

function ContractView({
  workspaceId,
  contract,
  back,
  search,
}: {
  workspaceId: string;
  contract: ContractDetail;
  back: ReactNode;
  search: ModuleSearch;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const mutations = useContractMutations(workspaceId, contract.id);
  const history = useContractHistory();
  const [step, setStep] = useState<Step | null>(null);
  const view: View = VIEWS.find((value) => value === search.view) ?? "contract";
  const dialog = (name: Step) => ({
    open: step === name,
    onOpenChange: (open: boolean) => setStep(open ? name : null),
  });
  const failed = (caught: unknown) =>
    toast.error(errorText(caught, t("service:contracts.saveError")));
  const restart = () =>
    mutations.restart.mutate(undefined, {
      onSuccess: () => toast.success(t("service:contracts.toast.restarted")),
      onError: failed,
    });
  const invoiceNow = () =>
    mutations.invoice.mutate(undefined, {
      onSuccess: (made) =>
        toast.success(
          t("service:contracts.fee.invoicedToast", { number: made.number }),
        ),
      onError: failed,
    });

  const actions: (RecordPageAction | false)[] = [
    allows(contract, "update") && {
      id: "edit",
      label: t("service:contracts.actions.edit"),
      icon: Pencil,
      onSelect: () => setStep("edit"),
    },
    allows(contract, "invoice") && {
      id: "invoice",
      label: t("service:contracts.fee.invoiceNow"),
      icon: ReceiptText,
      onSelect: invoiceNow,
    },
    allows(contract, "restart") && {
      id: "restart",
      label: t("service:contracts.actions.restart"),
      icon: RotateCcw,
      onSelect: restart,
    },
    allows(contract, "cancel") && {
      id: "cancel",
      label: t("service:contracts.actions.cancel"),
      icon: Ban,
      destructive: true,
      onSelect: () => setStep("cancel"),
    },
    allows(contract, "delete") && {
      id: "delete",
      label: t("service:contracts.actions.delete"),
      icon: Trash2,
      destructive: true,
      onSelect: () => setStep("delete"),
    },
  ];

  return (
    <>
      <RecordPageShell
        title={contract.name}
        number={contract.number}
        place={t("service:title")}
        back={back}
        status={<ContractStateBadge state={contract.state} />}
        meta={<span>{contract.customer.name}</span>}
        primaryAction={
          <>
            <RecordFavoriteButton
              workspaceId={workspaceId}
              recordType={CONTRACT_RECORD}
              recordId={contract.id}
              name={`${contract.number} · ${contract.name}`}
              path={`service/contracts/${contract.id}`}
            />
            {allows(contract, "renew") && (
              <RecordPrimaryAction
                icon={CalendarPlus}
                label={t("service:contracts.actions.renew")}
                variant={contract.endingSoon ? "default" : "outline"}
                onClick={() => setStep("renew")}
              />
            )}
          </>
        }
        moreActions={actions.filter((action) => action !== false)}
        tabs={[
          {
            value: "contract",
            label: t("service:contracts.page.views.contract"),
            icon: FileSignature,
          },
          {
            value: "history",
            label: t("service:contracts.page.views.history"),
            icon: History,
          },
        ]}
        tab={view}
        onTabChange={(next) =>
          void navigate({
            to: "/dashboard/workspace/$workspaceId/service/contracts/$contractId",
            params: { workspaceId, contractId: contract.id },
            search: next === "contract" ? {} : { view: next },
            replace: true,
          })
        }
        properties={
          <ContractProperties workspaceId={workspaceId} contract={contract} />
        }
      >
        {view === "contract" && (
          <div className="flex min-w-0 flex-col gap-8">
            <ContractUse contract={contract} />
            {contract.fee && (
              <ContractFee
                workspaceId={workspaceId}
                contract={contract}
                fee={contract.fee}
              />
            )}
            <ContractCovers workspaceId={workspaceId} contract={contract} />
            <ContractJobs workspaceId={workspaceId} contract={contract} />
            {contract.notes && (
              <RecordSection
                id="contract-notes"
                title={t("service:contracts.fields.notes")}
              >
                <p className="whitespace-pre-wrap text-sm">{contract.notes}</p>
              </RecordSection>
            )}
          </div>
        )}
        {view === "history" && (
          <RecordHistory
            workspaceId={workspaceId}
            recordType={CONTRACT_RECORD}
            recordId={contract.id}
            {...history}
          />
        )}
      </RecordPageShell>

      <ContractFormDialog
        workspaceId={workspaceId}
        contract={contract}
        {...dialog("edit")}
      />
      <RenewDialog
        contract={contract}
        mutations={mutations}
        {...dialog("renew")}
      />
      <CancelDialog
        contract={contract}
        mutations={mutations}
        {...dialog("cancel")}
      />
      <ConfirmDelete
        name={contract.number}
        description={t("service:contracts.page.deleteDescription")}
        pending={mutations.remove.isPending}
        onConfirm={() =>
          mutations.remove.mutate(undefined, {
            onSuccess: () =>
              void navigate({
                to: "/dashboard/workspace/$workspaceId/service",
                params: { workspaceId },
                search: { tab: "contracts" },
              }),
            onError: failed,
          })
        }
        {...dialog("delete")}
      />
    </>
  );
}

function ContractProperties({
  workspaceId,
  contract,
}: {
  workspaceId: string;
  contract: ContractDetail;
}) {
  const { t } = useTranslation();
  const day = useDay();
  const billing = useBillingLabels();
  return (
    <PropertyPanel title={t("service:contracts.page.details")}>
      <PropertyRow label={t("service:contracts.fields.customer")}>
        <CustomerLink
          workspaceId={workspaceId}
          customerId={contract.customer.id}
          name={contract.customer.name}
          app="service"
        />
      </PropertyRow>
      <PropertyRow label={t("service:contracts.fields.startsOn")}>
        {day(contract.startsOn)}
      </PropertyRow>
      <PropertyRow label={t("service:contracts.fields.endsOn")}>
        {contract.endsOn ? (
          <span className="flex flex-wrap items-center gap-1.5">
            {day(contract.endsOn)}
            {contract.endingSoon && contract.state === "active" && (
              <Badge variant="warning">
                {t("service:contracts.list.endingSoon")}
              </Badge>
            )}
          </span>
        ) : (
          <span className="text-muted-foreground">
            {t("service:contracts.list.noEnd")}
          </span>
        )}
      </PropertyRow>
      {contract.nextTermStartsOn && (
        <PropertyRow label={t("service:contracts.page.nextTerm")}>
          {day(contract.nextTermStartsOn)}
        </PropertyRow>
      )}
      <PropertyRow label={t("service:contracts.fields.responseHours")}>
        {contract.responseHours === null ? (
          <span className="text-muted-foreground">
            {t("service:contracts.page.none")}
          </span>
        ) : (
          t("service:contracts.page.withinHours", {
            count: contract.responseHours,
          })
        )}
      </PropertyRow>
      <PropertyRow label={t("service:contracts.fields.billing")}>
        {billing[contract.billing]}
      </PropertyRow>
      {contract.billing === "contract_rate" && !contract.pricesHidden && (
        <PropertyRow label={t("service:contracts.fields.contractRate")}>
          {contract.contractRate ?? (
            <span className="text-muted-foreground">
              {t("service:contracts.page.none")}
            </span>
          )}
        </PropertyRow>
      )}
      {contract.project && (
        <PropertyRow label={t("service:contracts.fields.project")}>
          {contract.project.name}
        </PropertyRow>
      )}
      <PropertyRow label={t("service:contracts.fields.renewalNoticeDays")}>
        {t("service:contracts.page.noticeDays", {
          count: contract.renewalNoticeDays,
        })}
      </PropertyRow>
      {contract.cancelReason && (
        <PropertyRow label={t("service:contracts.fields.cancelReason")}>
          {contract.cancelReason}
        </PropertyRow>
      )}
    </PropertyPanel>
  );
}

function ContractUse({ contract }: { contract: ContractDetail }) {
  const { t } = useTranslation();
  const describeUse = useUseText();
  const parts = describeUse(contract);
  return (
    <RecordSection id="contract-use" title={t("service:contracts.page.use")}>
      {parts.length === 0 ? (
        <SectionEmpty>{t("service:contracts.page.noAllowance")}</SectionEmpty>
      ) : (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {parts.map((part) => (
            <span key={part} className="rounded-md border px-2.5 py-1.5">
              {part}
            </span>
          ))}
          {isPastAllowance(contract) && (
            <Badge variant="error">
              {t("service:contracts.list.pastAllowance")}
            </Badge>
          )}
        </div>
      )}
      <p className="mt-2 text-muted-foreground text-xs">
        {t("service:contracts.page.useHint")}
      </p>
    </RecordSection>
  );
}

const ROW =
  "wrap-anywhere flex min-h-11 min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2";

function ContractCovers({
  workspaceId,
  contract,
}: {
  workspaceId: string;
  contract: ContractDetail;
}) {
  const { t } = useTranslation();
  const nothing = contract.units.length === 0 && contract.sites.length === 0;
  return (
    <RecordSection
      id="contract-covers"
      title={t("service:contracts.page.covers")}
    >
      {nothing ? (
        <SectionEmpty>{t("service:contracts.page.coversAll")}</SectionEmpty>
      ) : (
        <SectionList>
          {contract.units.map((unit) => (
            <li key={unit.id} className={ROW}>
              <Link
                to="/dashboard/workspace/$workspaceId/service/units/$unitId"
                params={{ workspaceId, unitId: unit.id }}
                className={TEXT_LINK}
              >
                {unit.name}
              </Link>
              {unit.serialNumber && (
                <span className="font-mono text-muted-foreground text-xs">
                  {unit.serialNumber}
                </span>
              )}
              {unit.moved && (
                <span className="text-muted-foreground text-xs">
                  {t("service:contracts.page.moved")}
                </span>
              )}
            </li>
          ))}
          {contract.sites.map((site) => (
            <li key={site.id} className={ROW}>
              <span>{site.name}</span>
              <span className="text-muted-foreground text-xs">
                {t("service:contracts.page.address")}
              </span>
            </li>
          ))}
        </SectionList>
      )}
    </RecordSection>
  );
}

function ContractJobs({
  workspaceId,
  contract,
}: {
  workspaceId: string;
  contract: ContractDetail;
}) {
  const { t, i18n } = useTranslation();
  return (
    <RecordSection id="contract-jobs" title={t("service:tabs.jobs")}>
      {contract.jobs.length === 0 ? (
        <SectionEmpty>{t("service:contracts.page.noJobs")}</SectionEmpty>
      ) : (
        <SectionList>
          {contract.jobs.map((job) => (
            <li key={job.id} className={ROW}>
              <div className="min-w-0 flex-1 basis-48">
                {jobLink(workspaceId, job.id, job.title, TEXT_LINK)}
                <MetaLine
                  className="flex"
                  parts={[
                    job.number,
                    formatDateMedium(job.createdAt, i18n.language),
                  ]}
                />
              </div>
              <ServiceJobStatusBadge status={job.status as ServiceJobStatus} />
            </li>
          ))}
        </SectionList>
      )}
    </RecordSection>
  );
}

/** The recurring fee: what it comes to, what is planned, what was invoiced. */
function ContractFee({
  workspaceId,
  contract,
  fee,
}: {
  workspaceId: string;
  contract: ContractDetail;
  fee: NonNullable<ContractDetail["fee"]>;
}) {
  const { t } = useTranslation();
  const day = useDay();
  const frequency = useFeeFrequencyLabels();
  const app = useInvoiceApp(workspaceId);
  const money = (value: string | null) => (
    <SalesMoney value={value} currency={fee.currency} />
  );
  return (
    <RecordSection id="contract-fee" title={t("service:contracts.fee.title")}>
      <div className="flex flex-wrap gap-2 text-sm">
        <span className="rounded-md border px-2.5 py-1.5">
          {money(fee.amount)} · {frequency[fee.frequency]}
        </span>
        <span className="rounded-md border px-2.5 py-1.5">
          {t("service:contracts.fee.invoicedLabel")}{" "}
          {money(contract.invoicedToDate)}
        </span>
        {contract.contractValue !== null && (
          <span className="rounded-md border px-2.5 py-1.5">
            {t("service:contracts.fee.valueLabel")}{" "}
            {money(contract.contractValue)}
          </span>
        )}
      </div>
      <h3 className="mt-4 mb-2 font-medium text-sm">
        {t("service:contracts.fee.planned")}
      </h3>
      {contract.plannedInvoices.length === 0 ? (
        <SectionEmpty>{t("service:contracts.fee.nothingPlanned")}</SectionEmpty>
      ) : (
        <SectionList>
          {contract.plannedInvoices.slice(0, 6).map((period) => (
            <li key={period.periodStart} className={`${ROW} text-sm`}>
              <span className="min-w-0">
                {t("service:contracts.fee.period", {
                  from: day(period.periodStart),
                  to: day(period.periodEnd),
                })}
              </span>
              {money(period.amount)}
            </li>
          ))}
        </SectionList>
      )}
      {contract.invoices.length > 0 && (
        <>
          <h3 className="mt-4 mb-2 font-medium text-sm">
            {t("service:contracts.fee.invoices")}
          </h3>
          <SectionList>
            {contract.invoices.map((invoice) => (
              <li key={invoice.invoiceId} className={`${ROW} text-sm`}>
                <span className="min-w-0">
                  {invoiceLink(
                    app,
                    workspaceId,
                    invoice.invoiceId,
                    <span className={TEXT_LINK}>{invoice.number}</span>,
                  )}{" "}
                  <span className="text-muted-foreground">
                    {t("service:contracts.fee.period", {
                      from: day(invoice.periodStart),
                      to: day(invoice.periodEnd),
                    })}
                  </span>
                </span>
                {invoice.status === "voided" && (
                  <Badge variant="outline">
                    {t("service:contracts.fee.voided")}
                  </Badge>
                )}
              </li>
            ))}
          </SectionList>
        </>
      )}
      <p className="mt-2 text-muted-foreground text-xs">
        {t("service:contracts.fee.hint")}
      </p>
    </RecordSection>
  );
}

type Mutations = ReturnType<typeof useContractMutations>;

function RenewDialog({
  contract,
  mutations,
  open,
  onOpenChange,
}: {
  contract: ContractDetail;
  mutations: Mutations;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [endsOn, setEndsOn] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setEndsOn("");
    setError(null);
  }, [open]);
  const after = contract.endsOn ?? contract.startsOn;
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("service:contracts.renew.title", { number: contract.number })}
      description={t("service:contracts.renew.description")}
      submitLabel={t("service:contracts.actions.renew")}
      submitDisabled={!endsOn || endsOn <= after}
      pending={mutations.renew.isPending}
      error={error}
      onSubmit={() =>
        mutations.renew.mutate(
          { endsOn },
          {
            onSuccess: () => {
              toast.success(t("service:contracts.toast.renewed"));
              onOpenChange(false);
            },
            onError: (caught) =>
              setError(errorText(caught, t("service:contracts.saveError"))),
          },
        )
      }
    >
      <FormField id={id} label={t("service:contracts.renew.endsOn")}>
        <Input
          id={id}
          type="date"
          min={after}
          value={endsOn}
          onChange={(event) => setEndsOn(event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

function CancelDialog({
  contract,
  mutations,
  open,
  onOpenChange,
}: {
  contract: ContractDetail;
  mutations: Mutations;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setReason("");
    setError(null);
  }, [open]);
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      destructive
      title={t("service:contracts.cancel.title", { number: contract.number })}
      description={t("service:contracts.cancel.description")}
      submitLabel={t("service:contracts.actions.cancel")}
      submitDisabled={!reason.trim()}
      pending={mutations.cancel.isPending}
      error={error}
      onSubmit={() =>
        mutations.cancel.mutate(
          { reason: reason.trim() },
          {
            onSuccess: () => {
              toast.success(t("service:contracts.toast.cancelled"));
              onOpenChange(false);
            },
            onError: (caught) =>
              setError(errorText(caught, t("service:contracts.saveError"))),
          },
        )
      }
    >
      <FormField id={id} label={t("service:contracts.cancel.reason")}>
        <Textarea
          id={id}
          rows={3}
          maxLength={500}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

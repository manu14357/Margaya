import { Link, useNavigate } from "@tanstack/react-router";
import {
  Ban,
  CircleDollarSign,
  ClipboardCheck,
  FileDown,
  FileText,
  History,
  Mail,
  Paperclip,
  Pause,
  Pencil,
  Play,
  Receipt,
  RotateCcw,
  SearchX,
  Trash2,
  UserRound,
  Wrench,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import RecordFavoriteButton from "@/components/app-record/record-favorite-button";
import RecordHistory from "@/components/app-record/record-history";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import Layout from "@/components/common/layout";
import { CustomerFiles } from "@/components/customers/customer-files";
import {
  ConfirmDelete,
  EmptyState,
  LoadError,
  RecordSkeleton,
} from "@/components/maintenance/maintenance-common";
import PageTitle from "@/components/page-title";
import { useRecordPdfDownload } from "@/components/pdf/download-pdf-button";
import { RecordPdfEmailDialog } from "@/components/pdf/record-pdf-email-dialog";
import { TaskContractors } from "@/components/people/task-contractors";
import { RecordComments } from "@/components/record-page/record-comments";
import {
  type RecordPageAction,
  RecordPageShell,
  RecordPrimaryAction,
} from "@/components/record-page/record-page-shell";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { AppGate } from "@/components/workspace-apps/app-gate";
import type { ServiceJob } from "@/fetchers/service/jobs";
import { useJobMutations } from "@/hooks/mutations/service/use-job-mutations";
import { useJob } from "@/hooks/queries/service/use-jobs";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDateMedium } from "@/lib/format";
import { HttpError } from "@/lib/http-error";
import type { ModuleSearch } from "@/lib/module-search";
import type { PostingProblem } from "@/lib/posting/preflight";
import { toast } from "@/lib/toast";
import { JobCostsSection } from "./job-costs";
import { JobCustomerSection } from "./job-customer";
import { JobDialogs, type JobStep } from "./job-dialogs";
import { JobEstimateSection } from "./job-estimate";
import { useJobHistory } from "./job-history";
import { JobProperties } from "./job-properties";
import {
  JobPartsSection,
  JobTimeSection,
  JobVisitsSection,
  JobWorkSection,
  TimerButton,
} from "./job-sections";
import { JobSignatureSection } from "./job-signature";
import {
  allows,
  isOpen,
  JOB_RECORD,
  JobDue,
  useJobError,
  useJobLabels,
  useJobProblem,
} from "./job-ui";
import { EstimateStatusBadge, ServiceJobStatusBadge } from "./status";

const VIEWS = [
  "job",
  "estimate",
  "costs",
  "customer",
  "files",
  "history",
] as const;
type View = (typeof VIEWS)[number];

type ServiceJobPageProps = {
  workspaceId: string;
  jobId: string;
  search: ModuleSearch;
};

/** One service job: the work, the estimate, what it cost and what happened. */
export function ServiceJobPage(props: ServiceJobPageProps) {
  const { t } = useTranslation();
  return (
    <AppGate workspaceId={props.workspaceId} appKey="service">
      <PageTitle title={t("service:tabs.jobs")} />
      <JobLoader {...props} />
    </AppGate>
  );
}

/** Inside the gate, so nothing is fetched while Service is off. */
function JobLoader({ workspaceId, jobId, search }: ServiceJobPageProps) {
  const { t } = useTranslation();
  const job = useJob(workspaceId, jobId);
  const missing =
    job.error instanceof HttpError &&
    (job.error.status === 404 || job.error.status === 403);
  const back = (
    <TopBarBack
      label={t("service:jobs.page.back")}
      link={
        <Link
          to="/dashboard/workspace/$workspaceId/service"
          params={{ workspaceId }}
          search={{ tab: "jobs" }}
        />
      }
    />
  );
  if (job.data && !missing) {
    return (
      <JobView
        key={job.data.id}
        workspaceId={workspaceId}
        job={job.data}
        back={back}
        search={search}
      />
    );
  }
  return (
    <Layout>
      <Layout.TopBar title={t("service:tabs.jobs")} back={back} />
      <Layout.Content>
        {job.isPending ? (
          <RecordSkeleton />
        ) : missing ? (
          <EmptyState
            icon={<SearchX aria-hidden />}
            title={t("service:jobs.page.notFoundTitle")}
            description={t("service:jobs.page.notFoundDescription")}
          />
        ) : (
          <LoadError onRetry={() => void job.refetch()} />
        )}
      </Layout.Content>
    </Layout>
  );
}

function JobView({
  workspaceId,
  job,
  back,
  search,
}: {
  workspaceId: string;
  job: ServiceJob;
  back: ReactNode;
  search: ModuleSearch;
}) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { canReadCosts, canUpdateServiceJobs } = useWorkspacePermission();
  const history = useJobHistory();
  const describeProblem = useJobProblem();
  const explain = useJobError();
  const labels = useJobLabels();
  const mutations = useJobMutations(workspaceId, job.id);
  const report = useRecordPdfDownload({
    workspaceId,
    recordType: JOB_RECORD,
    recordId: job.id,
    document: "report",
  });
  const [step, setStep] = useState<JobStep | null>(null);
  const [reopening, setReopening] = useState(false);
  const [emailing, setEmailing] = useState(false);
  const { move } = mutations;
  const moveTo = (action: "start" | "resume" | "reopen") =>
    move.mutate(
      { action, input: {} },
      {
        onSuccess: () => setReopening(false),
        onError: (caught) => toast.error(explain(caught)),
      },
    );

  // What most people do next is the button; the rest is in the menu.
  const primary = allows(job, "start") ? (
    <RecordPrimaryAction
      icon={Play}
      label={t("service:jobs.actions.start")}
      loading={move.isPending}
      onClick={() => moveTo("start")}
    />
  ) : allows(job, "resume") ? (
    <RecordPrimaryAction
      icon={Play}
      label={t("service:jobs.actions.resume")}
      loading={move.isPending}
      onClick={() => moveTo("resume")}
    />
  ) : allows(job, "complete") ? (
    <RecordPrimaryAction
      icon={ClipboardCheck}
      label={t("service:jobs.actions.complete")}
      onClick={() => setStep("complete")}
    />
  ) : (
    allows(job, "invoice") && (
      <RecordPrimaryAction
        icon={Receipt}
        label={t("service:jobs.actions.invoice")}
        onClick={() => setStep("invoice")}
      />
    )
  );

  const actions: (RecordPageAction | false)[] = [
    allows(job, "update") && {
      id: "edit",
      label: t("service:jobs.actions.edit"),
      icon: Pencil,
      onSelect: () => setStep("edit"),
    },
    allows(job, "hold") && {
      id: "hold",
      label: t("service:jobs.actions.hold"),
      icon: Pause,
      onSelect: () => setStep("hold"),
    },
    (allows(job, "start") || allows(job, "resume")) &&
      allows(job, "complete") && {
        id: "complete",
        label: t("service:jobs.actions.complete"),
        icon: ClipboardCheck,
        onSelect: () => setStep("complete"),
      },
    allows(job, "reopen") && {
      id: "reopen",
      label: t("service:jobs.actions.reopen"),
      icon: RotateCcw,
      disabled: move.isPending,
      // Reopening takes the customer's signature off, so it asks first.
      onSelect: () => (job.signature ? setReopening(true) : moveTo("reopen")),
    },
    job.status !== "cancelled" && {
      id: "report",
      label: t("service:jobs.actions.report"),
      icon: FileDown,
      disabled: report.busy,
      onSelect: () => void report.download(),
    },
    job.status !== "cancelled" &&
      canUpdateServiceJobs() && {
        id: "email-report",
        label: t("service:jobs.actions.emailReport"),
        icon: Mail,
        onSelect: () => setEmailing(true),
      },
    allows(job, "cancel") && {
      id: "cancel",
      label: t("service:jobs.actions.cancel"),
      icon: Ban,
      destructive: true,
      onSelect: () => setStep("cancel"),
    },
    allows(job, "delete") && {
      id: "delete",
      label: t("service:jobs.actions.delete"),
      icon: Trash2,
      destructive: true,
      onSelect: () => setStep("delete"),
    },
  ];

  const tabs: { value: View; label: string; icon: typeof Wrench }[] = [
    { value: "job", label: t("service:jobs.views.job"), icon: Wrench },
    {
      value: "estimate",
      label: t("service:jobs.views.estimate"),
      icon: FileText,
    },
    ...(canReadCosts()
      ? [
          {
            value: "costs",
            label: t("service:jobs.views.costs"),
            icon: CircleDollarSign,
          } as const,
        ]
      : []),
    {
      value: "customer",
      label: t("service:jobs.views.customer"),
      icon: UserRound,
    },
    { value: "files", label: t("service:jobs.views.files"), icon: Paperclip },
    { value: "history", label: t("service:jobs.views.history"), icon: History },
  ];
  const view =
    tabs.find((one) => one.value === search.view)?.value ?? ("job" as const);
  const unit = job.unit
    ? [job.unit.name, job.unit.serialNumber].filter(Boolean).join(" · ")
    : null;

  return (
    <>
      <RecordPageShell
        title={job.title}
        number={job.number}
        place={t("service:title")}
        back={back}
        status={
          <>
            <ServiceJobStatusBadge status={job.status} />
            {job.estimateStatus !== "none" && (
              <EstimateStatusBadge status={job.estimateStatus} />
            )}
          </>
        }
        meta={
          <>
            <span>
              {[job.customer.name, unit, labels.coverage[job.coverage]]
                .filter(Boolean)
                .join(" · ")}
            </span>
            <span>
              {t("service:jobs.createdBy", {
                name: job.createdBy?.name ?? t("service:jobs.someone"),
                date: formatDateMedium(job.createdAt, i18n.language),
              })}
            </span>
            {isOpen(job) && <JobDue job={job} />}
          </>
        }
        primaryAction={
          <>
            <RecordFavoriteButton
              workspaceId={workspaceId}
              recordType={JOB_RECORD}
              recordId={job.id}
              name={`${job.number} ${job.title}`}
              path={`service/jobs/${job.id}`}
            />
            <TimerButton job={job} mutations={mutations} quiet />
            {primary}
          </>
        }
        moreActions={actions.filter((action) => action !== false)}
        banner={
          job.status === "on_hold" && (
            <Alert variant="warning">
              <Pause aria-hidden />
              <AlertTitle>{t("service:jobs.onHoldTitle")}</AlertTitle>
              {job.holdReason && (
                <AlertDescription>{job.holdReason}</AlertDescription>
              )}
            </Alert>
          )
        }
        tabs={tabs}
        tab={view}
        onTabChange={(next) =>
          void navigate({
            to: "/dashboard/workspace/$workspaceId/service/jobs/$jobId",
            params: { workspaceId, jobId: job.id },
            search: next === "job" ? {} : { view: next },
            replace: true,
          })
        }
        propertiesOpen
        properties={<JobProperties workspaceId={workspaceId} job={job} />}
      >
        {view === "job" && (
          <div className="flex min-w-0 flex-col gap-8">
            <JobWorkSection job={job} mutations={mutations} />
            <JobTimeSection
              workspaceId={workspaceId}
              job={job}
              mutations={mutations}
            />
            <JobPartsSection
              workspaceId={workspaceId}
              job={job}
              mutations={mutations}
            />
            <JobVisitsSection workspaceId={workspaceId} job={job} />
            <JobSignatureSection workspaceId={workspaceId} job={job} />
            <TaskContractors
              workspaceId={workspaceId}
              taskId={job.task.id}
              kind="service"
            />
          </div>
        )}
        {view === "estimate" && (
          <JobEstimateSection
            workspaceId={workspaceId}
            job={job}
            mutations={mutations}
          />
        )}
        {view === "costs" && (
          <JobCostsSection workspaceId={workspaceId} job={job} />
        )}
        {view === "customer" && (
          <JobCustomerSection
            workspaceId={workspaceId}
            job={job}
            mutations={mutations}
          />
        )}
        {view === "files" && (
          <CustomerFiles
            workspaceId={workspaceId}
            customerId={job.customer.id}
            recordType={JOB_RECORD}
            recordId={job.id}
            canEdit={canUpdateServiceJobs() && job.status !== "cancelled"}
          />
        )}
        {view === "history" && (
          <div className="flex min-w-0 flex-col gap-8">
            <RecordComments
              workspaceId={workspaceId}
              recordType={JOB_RECORD}
              recordId={job.id}
            />
            <RecordHistory
              workspaceId={workspaceId}
              recordType={JOB_RECORD}
              recordId={job.id}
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
      <RecordPdfEmailDialog
        pdf={{
          workspaceId,
          recordType: JOB_RECORD,
          recordId: job.id,
          document: "report",
        }}
        documentName={t("service:jobs.report.title")}
        open={emailing}
        onOpenChange={setEmailing}
      />
      <JobDialogs
        workspaceId={workspaceId}
        job={job}
        mutations={mutations}
        step={step}
        onStepChange={setStep}
      />
      <ConfirmDelete
        name={job.number}
        title={t("service:jobs.reopen.title", { number: job.number })}
        action={t("service:jobs.actions.reopen")}
        description={t("service:jobs.reopen.signed", {
          name: job.signature?.name ?? "",
        })}
        pending={move.isPending}
        open={reopening}
        onOpenChange={setReopening}
        onConfirm={() => moveTo("reopen")}
      />
    </>
  );
}

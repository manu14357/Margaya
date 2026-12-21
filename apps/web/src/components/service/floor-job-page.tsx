import { Link } from "@tanstack/react-router";
import {
  ClipboardCheck,
  Clock,
  NotebookPen,
  Package,
  Pause,
  Phone,
  Play,
  SearchX,
} from "lucide-react";
import { type ReactNode, useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import WorkspaceLayout from "@/components/common/workspace-layout";
import { TaskInspections } from "@/components/inspection/task-inspections";
import { FloorEmpty } from "@/components/inventory/scan-floor";
import {
  EmptyState,
  LoadError,
  RecordSkeleton,
} from "@/components/maintenance/maintenance-common";
import PageTitle from "@/components/page-title";
import { BIG_BUTTON } from "@/components/production/floor-ui";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { useDay } from "@/components/purchasing/quote-ui";
import { FormField } from "@/components/purchasing/supplier-ui";
import { RecordFiles } from "@/components/record-page/record-files";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { AppGate } from "@/components/workspace-apps/app-gate";
import type { ServiceJob } from "@/fetchers/service/jobs";
import {
  type JobMutations,
  type OfflineJob,
  useJobMutations,
  useLogJobTime,
} from "@/hooks/mutations/service/use-job-mutations";
import { useJob } from "@/hooks/queries/service/use-jobs";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { HttpError } from "@/lib/http-error";
import type { ModuleSearch } from "@/lib/module-search";
import { noteProjectOpened } from "@/lib/offline-tasks/runtime";
import { toast } from "@/lib/toast";
import { today } from "./dispatch-days";
import { JobDialogs, type JobStep } from "./job-dialogs";
import { AddPartDialog } from "./job-part-dialogs";
import { LineRow, TimerButton, WorkDialog } from "./job-sections";
import { JobSignatureSection } from "./job-signature";
import { allows, JOB_RECORD, useJobError, useJobLabels } from "./job-ui";
import { ServiceJobStatusBadge } from "./status";
import { unitLabel } from "./unit-picker";

type ServiceFloorJobPageProps = {
  workspaceId: string;
  jobId: string;
  search: ModuleSearch;
};

/**
 * One job on a phone or a shared device: start it, time it, write what was
 * found and done, add parts and photos, and finish it. Big buttons only.
 */
export function ServiceFloorJobPage(props: ServiceFloorJobPageProps) {
  return (
    <AppGate workspaceId={props.workspaceId} appKey="service">
      <FloorJobLoader {...props} />
    </AppGate>
  );
}

function FloorJobLoader({ workspaceId, jobId }: ServiceFloorJobPageProps) {
  const { t } = useTranslation();
  const job = useJob(workspaceId, jobId);
  const missing =
    job.error instanceof HttpError &&
    (job.error.status === 404 || job.error.status === 403);
  return (
    <WorkspaceLayout
      title={t("service:pages.floor")}
      back={
        <TopBarBack
          label={t("service:pages.floor")}
          link={
            <Link
              to="/dashboard/workspace/$workspaceId/service/floor"
              params={{ workspaceId }}
            />
          }
        />
      }
    >
      <PageTitle title={job.data?.number ?? t("service:pages.floor")} />
      {job.data && !missing ? (
        <FloorJob key={job.data.id} workspaceId={workspaceId} job={job.data} />
      ) : job.isPending ? (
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
    </WorkspaceLayout>
  );
}

type Sheet = "notes" | "part" | "time";

function FloorJob({
  workspaceId,
  job,
}: {
  workspaceId: string;
  job: ServiceJob;
}) {
  const { t } = useTranslation();
  const day = useDay();
  const labels = useJobLabels();
  const explain = useJobError();
  // A technician's work waits on the device while there is no connection.
  const offline: OfflineJob = {
    projectId: job.project.id,
    summary: `${job.number} · ${job.title}`,
  };
  const mutations = useJobMutations(workspaceId, job.id, offline);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once per job
  useEffect(() => {
    noteProjectOpened({
      projectId: job.project.id,
      workspaceId,
      name: job.project.name,
    });
  }, [job.id]);
  const [step, setStep] = useState<JobStep | null>(null);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const { move } = mutations;
  const moveTo = (action: "start" | "resume") =>
    move.mutate(
      { action, input: {} },
      {
        onSuccess: (saved) =>
          toast.success(
            !saved
              ? t("service:floor.queued")
              : action === "start"
                ? t("service:floor.started")
                : t("service:floor.resumed"),
          ),
        onError: (caught) => toast.error(explain(caught)),
      },
    );
  const edits = allows(job, "update");
  const { canUpdateTasks } = useWorkspacePermission();
  const unit = job.unit && unitLabel(job.unit);
  const now = today();
  const upcoming = job.visits.filter((visit) => visit.day >= now);

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-4 pb-10">
      <header className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-muted-foreground text-sm">
            {job.number}
          </span>
          <ServiceJobStatusBadge status={job.status} />
        </div>
        <h1 className="break-words font-semibold text-2xl tracking-tight">
          {job.title}
        </h1>
        <p className="break-words text-base text-muted-foreground">
          {[job.customer.name, unit, labels.coverage[job.coverage]]
            .filter(Boolean)
            .join(" · ")}
        </p>
        {job.status === "on_hold" && job.holdReason && (
          <p className="text-base">
            {t("service:floor.waiting", { reason: job.holdReason })}
          </p>
        )}
      </header>

      <div className="grid gap-3 sm:grid-cols-2">
        {allows(job, "start") && (
          <Button
            className={BIG_BUTTON}
            loading={move.isPending}
            onClick={() => moveTo("start")}
          >
            <Play aria-hidden />
            {t("service:jobs.actions.start")}
          </Button>
        )}
        {allows(job, "resume") && (
          <Button
            className={BIG_BUTTON}
            loading={move.isPending}
            onClick={() => moveTo("resume")}
          >
            <Play aria-hidden />
            {t("service:jobs.actions.resume")}
          </Button>
        )}
        <TimerButton
          job={job}
          mutations={mutations}
          size="xl"
          className={BIG_BUTTON}
        />
        {edits && (
          <Button
            variant="outline"
            className={BIG_BUTTON}
            onClick={() => setSheet("notes")}
          >
            <NotebookPen aria-hidden />
            {t("service:floor.notes")}
          </Button>
        )}
        {edits && job.time.enabled && canUpdateTasks() && (
          <Button
            variant="outline"
            className={BIG_BUTTON}
            onClick={() => setSheet("time")}
          >
            <Clock aria-hidden />
            {t("service:floor.logTime")}
          </Button>
        )}
        {edits && (
          <Button
            variant="outline"
            className={BIG_BUTTON}
            onClick={() => setSheet("part")}
          >
            <Package aria-hidden />
            {t("service:floor.addPart")}
          </Button>
        )}
        {allows(job, "hold") && (
          <Button
            variant="outline"
            className={BIG_BUTTON}
            onClick={() => setStep("hold")}
          >
            <Pause aria-hidden />
            {t("service:jobs.actions.hold")}
          </Button>
        )}
        {allows(job, "complete") && (
          <Button
            variant={
              allows(job, "start") || allows(job, "resume")
                ? "outline"
                : "default"
            }
            className={BIG_BUTTON}
            onClick={() => setStep("complete")}
          >
            <ClipboardCheck aria-hidden />
            {t("service:jobs.actions.complete")}
          </Button>
        )}
      </div>

      <FloorFacts
        job={job}
        upcoming={upcoming.map((visit) => day(visit.day))}
      />

      <FloorSection title={t("service:jobs.work.title")}>
        <dl className="flex flex-col gap-3 rounded-lg border border-border bg-card px-4 py-3 text-base">
          <Text label={t("service:jobs.fields.problem")} value={job.problem} />
          <Text
            label={t("service:jobs.fields.findings")}
            value={job.findings}
          />
          <Text
            label={t("service:jobs.fields.resolution")}
            value={job.resolution}
          />
        </dl>
      </FloorSection>

      <TaskInspections
        taskId={job.task.id}
        projectId={job.task.projectId}
        workspaceId={workspaceId}
      />

      <FloorSection title={t("service:jobs.parts.title")}>
        {job.used.length === 0 ? (
          <FloorEmpty>{t("service:jobs.parts.empty")}</FloorEmpty>
        ) : (
          <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
            {job.used.map((line) => (
              <LineRow key={line.id} job={job} line={line} />
            ))}
          </ul>
        )}
      </FloorSection>

      <JobSignatureSection workspaceId={workspaceId} job={job} big />

      <RecordFiles
        workspaceId={workspaceId}
        recordType={JOB_RECORD}
        recordId={job.id}
        canEdit={edits || job.status === "completed"}
        title={t("service:floor.photos")}
      />

      <FloorSheets
        workspaceId={workspaceId}
        job={job}
        offline={offline}
        mutations={mutations}
        sheet={sheet}
        onClose={() => setSheet(null)}
      />
      <JobDialogs
        workspaceId={workspaceId}
        job={job}
        mutations={mutations}
        step={step}
        onStepChange={setStep}
      />
    </div>
  );
}

function FloorSheets({
  workspaceId,
  job,
  offline,
  mutations,
  sheet,
  onClose,
}: {
  workspaceId: string;
  job: ServiceJob;
  offline: OfflineJob;
  mutations: JobMutations;
  sheet: Sheet | null;
  onClose: () => void;
}) {
  const close = (open: boolean) => !open && onClose();
  return (
    <>
      <WorkDialog
        job={job}
        mutations={mutations}
        open={sheet === "notes"}
        onOpenChange={close}
      />
      <AddPartDialog
        workspaceId={workspaceId}
        job={job}
        mutations={mutations}
        kind="part"
        open={sheet === "part"}
        onOpenChange={close}
      />
      <LogTimeDialog
        workspaceId={workspaceId}
        job={job}
        offline={offline}
        open={sheet === "time"}
        onOpenChange={close}
      />
    </>
  );
}

const MINUTES = /^\d{1,4}$/;

/** Time worked, written afterwards; kept on the device while offline. */
function LogTimeDialog({
  workspaceId,
  job,
  offline,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  job: ServiceJob;
  offline: OfflineJob;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const base = useId();
  const explain = useJobError();
  const log = useLogJobTime(workspaceId, job.id, offline);
  const [minutes, setMinutes] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setMinutes("");
    setNote("");
    setError(null);
  }, [open]);
  const value = minutes.trim();
  const valid =
    MINUTES.test(value) && Number(value) >= 1 && Number(value) <= 1440;
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("service:floor.time.title")}
      description={t("service:floor.time.description")}
      submitLabel={t("service:floor.time.save")}
      submitDisabled={!valid}
      pending={log.isPending}
      error={error}
      onSubmit={() =>
        log.mutate(
          { minutes: Number(value), note: note.trim() || null },
          {
            onSuccess: (result) => {
              toast.success(
                result.queued
                  ? t("service:floor.time.queued")
                  : t("service:floor.time.saved"),
              );
              onOpenChange(false);
            },
            onError: (caught) => setError(explain(caught)),
          },
        )
      }
    >
      <FormField id={`${base}-minutes`} label={t("service:floor.time.minutes")}>
        <Input
          id={`${base}-minutes`}
          inputMode="numeric"
          className="h-12 text-lg"
          value={minutes}
          onChange={(event) => setMinutes(event.target.value)}
        />
      </FormField>
      <FormField id={`${base}-note`} label={t("service:floor.time.note")}>
        <Textarea
          id={`${base}-note`}
          rows={2}
          maxLength={500}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

/** Where to go and whom to call. */
function FloorFacts({
  job,
  upcoming,
}: {
  job: ServiceJob;
  upcoming: string[];
}) {
  const { t } = useTranslation();
  const address = job.address
    ? [job.address.name, ...job.address.lines].filter(Boolean).join("\n")
    : null;
  if (!job.contact && !address && upcoming.length === 0) return null;
  return (
    <dl className="grid gap-4 rounded-lg border border-border bg-card px-4 py-3 text-base sm:grid-cols-2">
      {job.contact && (
        <div className="min-w-0">
          <dt className="text-muted-foreground text-sm">
            {t("service:jobs.fields.contact")}
          </dt>
          <dd className="break-words">
            {job.contact.name}
            {job.contact.phone && (
              <a
                href={`tel:${job.contact.phone}`}
                className="mt-1 flex min-h-11 items-center gap-2 text-primary underline-offset-4 hover:underline"
              >
                <Phone aria-hidden className="size-4" />
                {job.contact.phone}
              </a>
            )}
          </dd>
        </div>
      )}
      {job.workSite === "customer_site" && address && (
        <div className="min-w-0">
          <dt className="text-muted-foreground text-sm">
            {t("service:jobs.fields.address")}
          </dt>
          <dd className="whitespace-pre-line break-words">{address}</dd>
        </div>
      )}
      {upcoming.length > 0 && (
        <div className="min-w-0">
          <dt className="text-muted-foreground text-sm">
            {t("service:dispatch.visits")}
          </dt>
          <dd className="break-words">{upcoming.join(", ")}</dd>
        </div>
      )}
    </dl>
  );
}

function FloorSection({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="font-semibold text-lg">{title}</h2>
      {children}
    </section>
  );
}

function Text({ label, value }: { label: string; value: string | null }) {
  const { t } = useTranslation();
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground text-sm">{label}</dt>
      <dd className="whitespace-pre-line break-words">
        {value || (
          <span className="text-muted-foreground">
            {t("service:floor.nothingYet")}
          </span>
        )}
      </dd>
    </div>
  );
}

import { Link, useNavigate } from "@tanstack/react-router";
import { Building2, HardHat, PackageCheck, Plus, Wrench } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import WorkspaceLayout from "@/components/common/workspace-layout";
import { PickRow } from "@/components/inventory/scan-choices";
import { ScanField } from "@/components/inventory/scan-field";
import { FloorEmpty } from "@/components/inventory/scan-floor";
import {
  EmptyState,
  LoadError,
  RecordSkeleton,
} from "@/components/maintenance/maintenance-common";
import PageTitle from "@/components/page-title";
import { ClockLink } from "@/components/people/clock-link";
import useAuth from "@/components/providers/auth-provider/hooks/use-auth";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { useDay } from "@/components/purchasing/quote-ui";
import { FormField, orNull } from "@/components/purchasing/supplier-ui";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { AppGate } from "@/components/workspace-apps/app-gate";
import type { ServiceJobSummary } from "@/fetchers/service/jobs";
import { useCreateJob } from "@/hooks/mutations/service/use-job-mutations";
import { useFloorFind, useJobs } from "@/hooks/queries/service/use-jobs";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import type { ModuleSearch } from "@/lib/module-search";
import { useSharedDeviceMode } from "@/lib/shared-device";
import { useJobCall } from "./job-ui";
import { ServiceJobStatusBadge } from "./status";
import { unitLabel } from "./unit-picker";

type ServiceFloorPageProps = {
  workspaceId: string;
  search: ModuleSearch;
};

/** Who a new job from the floor is for. */
type Start = {
  customer: { id: string; name: string };
  unit: { id: string; name: string; serialNumber: string | null } | null;
};

/**
 * Service on a phone or a shared device: the person's own jobs, and a scan
 * or search of a serial number, a job or a customer to open or start one.
 */
export function ServiceFloorPage(props: ServiceFloorPageProps) {
  return (
    <AppGate workspaceId={props.workspaceId} appKey="service">
      <FloorFrame {...props} />
    </AppGate>
  );
}

function FloorFrame({ workspaceId, search }: ServiceFloorPageProps) {
  const { t } = useTranslation();
  const onDevice = useSharedDeviceMode();
  const { canReadServiceJobs, isCheckingPermissions } =
    useWorkspacePermission();
  return (
    <WorkspaceLayout
      title={t("service:pages.floor")}
      back={
        // A device has only the floor of this module.
        onDevice ? undefined : (
          <TopBarBack
            label={t("service:title")}
            link={
              <Link
                to="/dashboard/workspace/$workspaceId/service"
                params={{ workspaceId }}
                search={{ tab: "jobs" }}
              />
            }
          />
        )
      }
    >
      <PageTitle title={t("service:pages.floor")} />
      {isCheckingPermissions ? (
        <RecordSkeleton />
      ) : !canReadServiceJobs() ? (
        <EmptyState
          icon={<Wrench aria-hidden />}
          title={t("service:floor.noAccessTitle")}
          description={t("service:floor.noAccessDescription")}
        />
      ) : (
        <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 py-4 pb-10">
          <ClockLink workspaceId={workspaceId} />
          <FloorFind workspaceId={workspaceId} initial={search.q ?? ""} />
          <MyJobs workspaceId={workspaceId} />
        </div>
      )}
    </WorkspaceLayout>
  );
}

const floorJob = "/dashboard/workspace/$workspaceId/service/floor/jobs/$jobId";

/** A scan or a typed text: its jobs, then units and customers to start one. */
function FloorFind({
  workspaceId,
  initial,
}: {
  workspaceId: string;
  initial: string;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { canCreateServiceJobs } = useWorkspacePermission();
  const [q, setQ] = useState(initial);
  const [start, setStart] = useState<Start | null>(null);
  const found = useFloorFind(workspaceId, q);
  const open = (job: Pick<ServiceJobSummary, "id">) =>
    void navigate({ to: floorJob, params: { workspaceId, jobId: job.id } });
  const data = found.data;
  const creates = canCreateServiceJobs() && data?.canCreate === true;
  const nothing =
    data &&
    data.jobs.length === 0 &&
    data.units.length === 0 &&
    data.customers.length === 0;

  // One job and nothing else: the scan meant it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when an answer arrives
  useEffect(() => {
    if (
      data?.jobs.length === 1 &&
      data.units.length === 0 &&
      data.customers.length === 0 &&
      data.jobs[0]
    ) {
      open(data.jobs[0]);
    }
  }, [data]);

  return (
    <div className="flex flex-col gap-3">
      <ScanField
        floor
        label={t("service:floor.scan")}
        hint={t("service:floor.scanHint")}
        pending={found.isFetching}
        onCode={(code) => setQ(code.trim())}
      />
      {q && found.isError && <LoadError onRetry={() => void found.refetch()} />}
      {q && nothing && (
        <FloorEmpty>{t("service:floor.nothingFound", { code: q })}</FloorEmpty>
      )}
      {data && q && !nothing && (
        <div className="flex flex-col gap-2">
          {data.jobs.map((job) => (
            <PickRow
              key={job.id}
              floor
              icon={<Wrench aria-hidden />}
              title={`${job.number} · ${job.title}`}
              detail={[job.customer.name, job.unit && unitLabel(job.unit)]
                .filter(Boolean)
                .join(" · ")}
              value={<ServiceJobStatusBadge status={job.status} />}
              onClick={() => open(job)}
            />
          ))}
          {creates &&
            data.units.map((unit) => (
              <PickRow
                key={unit.id}
                floor
                icon={<PackageCheck aria-hidden />}
                title={t("service:floor.newForUnit", {
                  unit: unitLabel(unit),
                })}
                detail={unit.customer.name}
                value={<Plus aria-hidden className="size-5" />}
                onClick={() =>
                  setStart({
                    customer: unit.customer,
                    unit,
                  })
                }
              />
            ))}
          {creates &&
            data.customers.map((customer) => (
              <PickRow
                key={customer.id}
                floor
                icon={<Building2 aria-hidden />}
                title={t("service:floor.newForCustomer", {
                  customer: customer.name,
                })}
                detail={customer.number}
                value={<Plus aria-hidden className="size-5" />}
                onClick={() => setStart({ customer, unit: null })}
              />
            ))}
        </div>
      )}
      <FloorCreateDialog
        workspaceId={workspaceId}
        start={start}
        onClose={() => setStart(null)}
        onCreated={(jobId) =>
          void navigate({ to: floorJob, params: { workspaceId, jobId } })
        }
      />
    </div>
  );
}

/** A new job on the spot, for the person who makes it. */
function FloorCreateDialog({
  workspaceId,
  start,
  onClose,
  onCreated,
}: {
  workspaceId: string;
  start: Start | null;
  onClose: () => void;
  onCreated: (jobId: string) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { user } = useAuth();
  const create = useCreateJob(workspaceId);
  const call = useJobCall();
  const [title, setTitle] = useState("");
  const [problem, setProblem] = useState("");
  const [error, setError] = useState<string | null>(null);
  const open = start !== null;
  useEffect(() => {
    if (!start) return;
    setTitle(start.unit ? unitLabel(start.unit) : "");
    setProblem("");
    setError(null);
  }, [start]);
  const submit = () => {
    if (!start) return;
    setError(null);
    const input = {
      title: title.trim(),
      customerId: start.customer.id,
      unitId: start.unit?.id ?? null,
      problem: orNull(problem),
      ...(user?.id ? { assigneeIds: [user.id] } : {}),
    };
    void call.run(
      input,
      async (extra) => {
        const made = await create.mutateAsync({ ...input, ...extra });
        onClose();
        onCreated(made.id);
      },
      setError,
    );
  };
  return (
    <>
      <FormDialog
        open={open}
        onOpenChange={(next) => !next && onClose()}
        title={t("service:floor.newTitle")}
        description={
          start
            ? [start.customer.name, start.unit && unitLabel(start.unit)]
                .filter(Boolean)
                .join(" · ")
            : undefined
        }
        submitLabel={t("service:jobs.create.submit")}
        submitDisabled={!title.trim()}
        pending={create.isPending || call.pending}
        error={error}
        onSubmit={submit}
      >
        <FormField id={`${id}-title`} label={t("service:jobs.fields.title")}>
          <Input
            id={`${id}-title`}
            value={title}
            maxLength={500}
            required
            onChange={(event) => setTitle(event.target.value)}
          />
        </FormField>
        <FormField
          id={`${id}-problem`}
          label={t("service:jobs.fields.problem")}
        >
          <Textarea
            id={`${id}-problem`}
            rows={4}
            maxLength={10_000}
            value={problem}
            onChange={(event) => setProblem(event.target.value)}
          />
        </FormField>
      </FormDialog>
      {call.dialog}
    </>
  );
}

/** The person's own open jobs, the one with a visit soonest first. */
function MyJobs({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const day = useDay();
  const jobs = useJobs(workspaceId, {
    personId: "me",
    status: "active",
    sort: "due",
    limit: "100",
  });
  const rows = [...(jobs.data?.jobs ?? [])].sort((a, b) =>
    (a.nextVisit?.day ?? "9999").localeCompare(b.nextVisit?.day ?? "9999"),
  );
  return (
    <section aria-labelledby="floor-mine" className="flex flex-col gap-3">
      <h2
        id="floor-mine"
        className="flex items-center gap-2 font-semibold text-lg"
      >
        <HardHat aria-hidden className="size-5 text-muted-foreground" />
        {t("service:floor.mine")}
      </h2>
      {jobs.isPending ? (
        <div className="flex flex-col gap-2" aria-busy="true">
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
        </div>
      ) : jobs.isError ? (
        <LoadError onRetry={() => void jobs.refetch()} />
      ) : rows.length === 0 ? (
        <FloorEmpty>{t("service:floor.noJobs")}</FloorEmpty>
      ) : (
        <div className="flex flex-col gap-2">
          {rows.map((job) => (
            <PickRow
              key={job.id}
              floor
              title={`${job.number} · ${job.title}`}
              detail={[
                job.customer.name,
                job.unit && unitLabel(job.unit),
                job.nextVisit &&
                  t("service:floor.visit", { date: day(job.nextVisit.day) }),
              ]
                .filter(Boolean)
                .join(" · ")}
              value={<ServiceJobStatusBadge status={job.status} />}
              onClick={() =>
                void navigate({
                  to: floorJob,
                  params: { workspaceId, jobId: job.id },
                })
              }
            />
          ))}
        </div>
      )}
    </section>
  );
}

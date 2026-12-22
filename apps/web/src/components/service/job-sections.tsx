import { Link } from "@tanstack/react-router";
import {
  CalendarPlus,
  Clock,
  MoreHorizontal,
  Pencil,
  Play,
  Plus,
  Square,
  Trash2,
  Undo2,
} from "lucide-react";
import { type ReactNode, useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useFormatQuantity } from "@/components/inventory/quantity";
import {
  ConfirmDelete,
  LoadError,
  MetaLine,
  RecordSection,
  SectionEmpty,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { useDay } from "@/components/purchasing/quote-ui";
import {
  FormField,
  orNull,
  TEXT_LINK,
} from "@/components/purchasing/supplier-ui";
import { SalesMoney } from "@/components/sales/money";
import ElapsedTime from "@/components/time-entry/elapsed-time";
import LogTimeForm from "@/components/time-entry/log-time-form";
import { Button } from "@/components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "@/components/ui/menu";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import type {
  ServiceJob,
  ServiceJobLine,
  ServiceVisit,
} from "@/fetchers/service/jobs";
import {
  type JobMutations,
  useVisitMutations,
} from "@/hooks/mutations/service/use-job-mutations";
import useGetTimeEntriesByTaskId from "@/hooks/queries/time-entry/use-get-time-entries";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import { formatDateMedium } from "@/lib/format";
import { formatLoggedTime } from "@/lib/time-entry/format";
import { toast } from "@/lib/toast";
import {
  AddPartDialog,
  EditPartDialog,
  ReturnPartDialog,
} from "./job-part-dialogs";
import { allows, useJobError } from "./job-ui";
import { VisitDialog } from "./visit-dialog";

// What happens on a job: the words, the hours, the parts and the visits.

type SectionProps = {
  workspaceId: string;
  job: ServiceJob;
  mutations: JobMutations;
};

/** What was wrong, what was found, what was done. */
export function JobWorkSection({
  job,
  mutations,
}: Omit<SectionProps, "workspaceId">) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const text = (label: string, value: string | null, empty?: string) =>
    value || empty ? (
      <div className="min-w-0 space-y-1">
        <h3 className="text-muted-foreground text-xs">{label}</h3>
        {value ? (
          <p className="whitespace-pre-line break-words text-sm">{value}</p>
        ) : (
          <p className="text-muted-foreground text-sm">{empty}</p>
        )}
      </div>
    ) : null;
  return (
    <RecordSection
      id="job-work"
      title={t("service:jobs.work.title")}
      actions={
        allows(job, "update") && (
          <Button variant="ghost" size="xs" onClick={() => setEditing(true)}>
            <Pencil aria-hidden />
            {t("service:jobs.work.write")}
          </Button>
        )
      }
    >
      <div className="flex min-w-0 flex-col gap-4 rounded-md border border-border bg-card px-3 py-3">
        {text(
          t("service:jobs.fields.problem"),
          job.problem,
          t("service:jobs.work.noProblem"),
        )}
        {text(t("service:jobs.fields.findings"), job.findings)}
        {text(
          t("service:jobs.fields.resolution"),
          job.resolution,
          t("service:jobs.work.noResolution"),
        )}
        {job.signedByName &&
          text(t("service:jobs.fields.signedByName"), job.signedByName)}
      </div>
      <WorkDialog
        job={job}
        mutations={mutations}
        open={editing}
        onOpenChange={setEditing}
      />
    </RecordSection>
  );
}

export function WorkDialog({
  job,
  mutations,
  open,
  onOpenChange,
}: Omit<SectionProps, "workspaceId"> & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const explain = useJobError();
  const { work } = mutations;
  const [findings, setFindings] = useState("");
  const [resolution, setResolution] = useState("");
  const [error, setError] = useState<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: filled when the dialog opens; a refetch must not undo typing
  useEffect(() => {
    if (!open) return;
    setFindings(job.findings ?? "");
    setResolution(job.resolution ?? "");
    setError(null);
  }, [open]);
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("service:jobs.work.editTitle")}
      description={t("service:jobs.work.editDescription")}
      submitLabel={t("service:jobs.edit.submit")}
      pending={work.isPending}
      error={error}
      onSubmit={() => {
        setError(null);
        work.mutate(
          { findings: orNull(findings), resolution: orNull(resolution) },
          {
            onSuccess: () => onOpenChange(false),
            onError: (caught) => setError(explain(caught)),
          },
        );
      }}
    >
      <FormField
        id={`${id}-findings`}
        label={t("service:jobs.fields.findings")}
        hint={t("service:jobs.complete.findingsHint")}
      >
        <Textarea
          id={`${id}-findings`}
          rows={4}
          maxLength={10_000}
          value={findings}
          onChange={(event) => setFindings(event.target.value)}
        />
      </FormField>
      <FormField
        id={`${id}-resolution`}
        label={t("service:jobs.fields.resolution")}
        hint={t("service:jobs.complete.resolutionHint")}
      >
        <Textarea
          id={`${id}-resolution`}
          rows={4}
          maxLength={10_000}
          value={resolution}
          onChange={(event) => setResolution(event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

/**
 * Starts or stops the caller's own timer on the job, once the job is started:
 * before that, starting the work is the one thing to press.
 */
export function TimerButton({
  job,
  mutations,
  size = "xs",
  quiet = false,
  className,
}: Omit<SectionProps, "workspaceId"> & {
  size?: "xs" | "default" | "lg" | "xl";
  /** An outline button beside the page's main action. */
  quiet?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const explain = useJobError();
  const { canUpdateTasks } = useWorkspacePermission();
  const { timer } = mutations;
  const since = job.time.ownRunningSince;
  if (
    !allows(job, "update") ||
    !job.time.enabled ||
    !canUpdateTasks() ||
    (!since && job.status !== "in_progress")
  ) {
    return null;
  }
  return (
    <Button
      variant={since || quiet ? "outline" : "default"}
      size={size}
      className={className}
      loading={timer.isPending}
      onClick={() =>
        timer.mutate(since ? "stop" : "start", {
          onError: (caught) => toast.error(explain(caught)),
        })
      }
    >
      {since ? <Square aria-hidden /> : <Play aria-hidden />}
      {/* Beside the page's main action, a phone shows the icon (and the clock). */}
      <span className={cn(quiet && "sr-only sm:not-sr-only")}>
        {since ? t("service:jobs.time.stop") : t("service:jobs.time.start")}
      </span>
      {since && (
        <ElapsedTime startTime={since} className="font-mono tabular-nums" />
      )}
    </Button>
  );
}

/** The time on the job's task: time logged later and each entry; the timer is in the header. */
export function JobTimeSection({ workspaceId, job }: SectionProps) {
  const { t, i18n } = useTranslation();
  const entries = useGetTimeEntriesByTaskId(job.task.id, {
    enabled: job.time.enabled,
  });
  const { canUpdateTasks } = useWorkspacePermission();
  const [logging, setLogging] = useState(false);
  const rows = entries.data ?? [];
  const canLog = job.time.enabled && canUpdateTasks() && allows(job, "update");
  return (
    <RecordSection
      id="job-time"
      title={
        job.time.seconds > 0
          ? `${t("service:jobs.time.title")} · ${formatLoggedTime(job.time.seconds, t)}`
          : t("service:jobs.time.title")
      }
      actions={
        canLog && (
          <Popover open={logging} onOpenChange={setLogging}>
            <PopoverTrigger asChild>
              <Button variant="ghost" size="xs">
                <Clock aria-hidden />
                {t("service:jobs.time.log")}
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-72 p-3" align="end">
              <LogTimeForm taskId={job.task.id} workspaceId={workspaceId} />
            </PopoverContent>
          </Popover>
        )
      }
    >
      {!job.time.enabled ? (
        <SectionEmpty>{t("service:jobs.time.off")}</SectionEmpty>
      ) : entries.isPending ? (
        <Skeleton className="h-12 w-full" />
      ) : entries.isError ? (
        <LoadError onRetry={() => void entries.refetch()} />
      ) : rows.length === 0 ? (
        <SectionEmpty>{t("service:jobs.time.empty")}</SectionEmpty>
      ) : (
        <SectionList>
          {rows.map((entry) => (
            <li
              key={entry.id}
              className="flex min-w-0 items-center gap-3 px-3 py-2 text-sm"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate">
                  {entry.userName ?? t("tasks:timeTracking.formerMember")}
                </span>
                <MetaLine
                  parts={[
                    formatDateMedium(entry.startTime, i18n.language),
                    entry.description,
                  ]}
                />
              </span>
              <span className="shrink-0 tabular-nums">
                {entry.duration === null ? (
                  <ElapsedTime startTime={entry.startTime} />
                ) : (
                  formatLoggedTime(entry.duration, t)
                )}
              </span>
            </li>
          ))}
        </SectionList>
      )}
      {rows.length > 0 && (
        <p className="text-muted-foreground text-xs">
          <Link
            to="/dashboard/workspace/$workspaceId/project/$projectId/task/$taskId"
            params={{
              workspaceId,
              projectId: job.task.projectId,
              taskId: job.task.id,
            }}
            className={TEXT_LINK}
          >
            {t("service:jobs.time.onTask", { key: job.task.key })}
          </Link>
        </p>
      )}
    </RecordSection>
  );
}

/** One line of the job: what, how much and, for who may see it, the price. */
export function LineRow({
  job,
  line,
  mark,
  actions,
}: {
  job: ServiceJob;
  line: ServiceJobLine;
  mark?: ReactNode;
  actions?: ReactNode;
}) {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  return (
    <li className="flex min-w-0 items-start gap-2 px-3 py-2 text-sm sm:items-center">
      <div className="grid min-w-0 flex-1 gap-x-4 gap-y-0.5 sm:grid-cols-[minmax(0,1fr)_6rem_7rem] sm:items-center">
        <span className="min-w-0">
          <span className="block break-words">{line.description}</span>
          {mark}
          {line.lots.length > 0 && (
            <span className="block break-words text-muted-foreground text-xs">
              {line.lots.map((lot) => lot.number).join(", ")}
            </span>
          )}
        </span>
        <span className="text-muted-foreground text-xs tabular-nums sm:text-right sm:text-foreground sm:text-sm">
          {line.kind === "labour"
            ? t("service:jobs.lines.hoursShort", {
                hours: format(line.quantity),
              })
            : format(line.quantity, line.item?.unit)}
        </span>
        <span className="tabular-nums sm:text-right">
          <SalesMoney value={line.amount} currency={job.currency} />
        </span>
      </div>
      {actions && <div className="shrink-0">{actions}</div>}
    </li>
  );
}

type PartStep = { step: "return" | "edit"; line: ServiceJobLine };

/** Parts and charges that went into the job. */
export function JobPartsSection({ workspaceId, job, mutations }: SectionProps) {
  const { t } = useTranslation();
  const [adding, setAdding] = useState<"part" | "charge">("part");
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<PartStep | null>(null);
  const editable = allows(job, "update");
  const add = (kind: "part" | "charge") => {
    setAdding(kind);
    setOpen(true);
  };
  return (
    <RecordSection
      id="job-parts"
      title={t("service:jobs.parts.title")}
      actions={
        editable && (
          <>
            <Button variant="ghost" size="xs" onClick={() => add("charge")}>
              {t("service:jobs.parts.addCharge")}
            </Button>
            <Button variant="outline" size="xs" onClick={() => add("part")}>
              <Plus aria-hidden />
              {t("service:jobs.parts.addPart")}
            </Button>
          </>
        )
      }
    >
      {job.used.length === 0 ? (
        <SectionEmpty>{t("service:jobs.parts.empty")}</SectionEmpty>
      ) : (
        <SectionList>
          {job.used.map((line) => (
            <LineRow
              key={line.id}
              job={job}
              line={line}
              mark={
                line.stockPending ? (
                  <span className="text-muted-foreground text-xs">
                    {t("service:jobs.parts.atFinish")}
                  </span>
                ) : line.fromStock ? (
                  <span className="text-muted-foreground text-xs">
                    {t("service:jobs.parts.stocked")}
                  </span>
                ) : undefined
              }
              actions={
                editable && (
                  <Menu>
                    <MenuTrigger
                      render={
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={t("service:jobs.parts.actionsFor", {
                            name: line.description,
                          })}
                        />
                      }
                    >
                      <MoreHorizontal aria-hidden />
                    </MenuTrigger>
                    <MenuPopup align="end">
                      {/* Changing a used part needs sales_price:read. */}
                      {job.pricesShown && (
                        <MenuItem
                          onClick={() => setStep({ step: "edit", line })}
                        >
                          <Pencil aria-hidden />
                          {t("service:jobs.parts.edit")}
                        </MenuItem>
                      )}
                      <MenuItem
                        onClick={() => setStep({ step: "return", line })}
                      >
                        {line.fromStock ? (
                          <Undo2 aria-hidden />
                        ) : (
                          <Trash2 aria-hidden />
                        )}
                        {line.fromStock
                          ? t("service:jobs.parts.return")
                          : t("service:jobs.parts.remove")}
                      </MenuItem>
                    </MenuPopup>
                  </Menu>
                )
              }
            />
          ))}
        </SectionList>
      )}
      <AddPartDialog
        workspaceId={workspaceId}
        job={job}
        mutations={mutations}
        kind={adding}
        open={open}
        onOpenChange={setOpen}
      />
      {step && (
        <>
          <ReturnPartDialog
            job={job}
            line={step.line}
            mutations={mutations}
            open={step.step === "return"}
            onOpenChange={(next) => !next && setStep(null)}
          />
          <EditPartDialog
            job={job}
            line={step.line}
            mutations={mutations}
            open={step.step === "edit"}
            onOpenChange={(next) => !next && setStep(null)}
          />
        </>
      )}
    </RecordSection>
  );
}

/** Who goes there and when, as planned on the dispatch board. */
export function JobVisitsSection({
  workspaceId,
  job,
}: Omit<SectionProps, "mutations">) {
  const { t } = useTranslation();
  const day = useDay();
  const format = useFormatQuantity();
  const explain = useJobError();
  const { remove } = useVisitMutations(workspaceId);
  const [visit, setVisit] = useState<ServiceVisit | null>(null);
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState<ServiceVisit | null>(null);
  const plans = allows(job, "assign");
  if (!plans && job.visits.length === 0) return null;
  const edit = (next: ServiceVisit | null) => {
    setVisit(next);
    setOpen(true);
  };
  return (
    <RecordSection
      id="job-visits"
      title={t("service:dispatch.visits")}
      actions={
        plans && (
          <Button variant="outline" size="xs" onClick={() => edit(null)}>
            <CalendarPlus aria-hidden />
            {t("service:dispatch.plan")}
          </Button>
        )
      }
    >
      {job.visits.length === 0 ? (
        <SectionEmpty>{t("service:dispatch.noVisits")}</SectionEmpty>
      ) : (
        <SectionList>
          {job.visits.map((one) => (
            <li
              key={one.id}
              className="flex min-w-0 items-center gap-2 px-3 py-2 text-sm"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate">{one.user.name}</span>
                <MetaLine
                  parts={[
                    day(one.day),
                    t("service:jobs.lines.hoursShort", {
                      hours: format(one.hours),
                    }),
                    one.note,
                  ]}
                />
              </span>
              {plans && (
                <>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("service:dispatch.editVisit", {
                      name: one.user.name,
                    })}
                    onClick={() => edit(one)}
                  >
                    <Pencil aria-hidden />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("service:dispatch.removeVisit", {
                      name: one.user.name,
                    })}
                    onClick={() => setRemoving(one)}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                </>
              )}
            </li>
          ))}
        </SectionList>
      )}
      {plans && (
        <VisitDialog
          workspaceId={workspaceId}
          job={job}
          visit={visit}
          open={open}
          onOpenChange={setOpen}
        />
      )}
      <ConfirmDelete
        name={removing?.user.name ?? ""}
        title={t("service:dispatch.removeTitle")}
        action={t("service:dispatch.remove")}
        description={t("service:dispatch.removeDescription", {
          name: removing?.user.name ?? "",
          date: removing ? day(removing.day) : "",
        })}
        open={removing !== null}
        onOpenChange={(next) => !next && setRemoving(null)}
        pending={remove.isPending}
        onConfirm={() => {
          if (!removing) return;
          remove.mutate(removing.id, {
            onSuccess: () => setRemoving(null),
            onError: (caught) => toast.error(explain(caught)),
          });
        }}
      />
    </RecordSection>
  );
}

import { useCallback, useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSubmissionKey } from "@/components/inventory/count-errors";
import { QuantityInput } from "@/components/inventory/pickers";
import { isQuantity, useFormatQuantity } from "@/components/inventory/quantity";
import { OptionSelect } from "@/components/maintenance/maintenance-common";
import ProjectMemberPicker from "@/components/project/project-member-picker";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { useDay } from "@/components/purchasing/quote-ui";
import { FormField, orNull } from "@/components/purchasing/supplier-ui";
import { Input } from "@/components/ui/input";
import type { PlannedVisit } from "@/fetchers/service/jobs";
import { useVisitMutations } from "@/hooks/mutations/service/use-job-mutations";
import { toast } from "@/lib/toast";
import { useJobError } from "./job-ui";

type PlannedJob = { id: string; number: string; title: string };
type PlannedVisitFields = {
  id: string;
  day: string;
  hours: string;
  note: string | null;
  user: { id: string; name: string };
};

/**
 * Says what doesn't fit, after the visit was planned: too many hours or a
 * day away. It never stops anybody.
 */
export function useVisitWarnings() {
  const { t } = useTranslation();
  const day = useDay();
  const format = useFormatQuantity();
  return useCallback(
    (warnings: PlannedVisit["warnings"]) => {
      for (const warning of warnings) {
        toast.warning(
          warning.code === "absent"
            ? t("service:dispatch.warnings.absent", { date: day(warning.day) })
            : t("service:dispatch.warnings.doubleBooked", {
                date: day(warning.day),
                hours: format(warning.hours ?? "0"),
                capacity: format(warning.capacity ?? "0"),
              }),
        );
      }
    },
    [day, format, t],
  );
}

/** Sends someone to a job on a day, or changes who, when and how long. */
export function VisitDialog({
  workspaceId,
  job,
  jobs,
  start,
  visit,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  /** Null: one of `jobs` is chosen here. */
  job: PlannedJob | null;
  jobs?: readonly PlannedJob[];
  /** Where on the board it was opened. */
  start?: { userId?: string; day?: string };
  /** Null: a new visit. */
  visit: PlannedVisitFields | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const id = (field: string) => `${baseId}-${field}`;
  const explain = useJobError();
  const warn = useVisitWarnings();
  const submission = useSubmissionKey();
  const { plan, update } = useVisitMutations(workspaceId);
  const [jobId, setJobId] = useState<string | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [day, setDay] = useState("");
  const [hours, setHours] = useState("2");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: filled when the dialog opens
  useEffect(() => {
    if (!open) return;
    submission.settle();
    setJobId(job?.id ?? (jobs?.length === 1 ? (jobs[0]?.id ?? null) : null));
    setUserId(visit?.user.id ?? start?.userId ?? null);
    setDay(visit?.day ?? start?.day ?? "");
    setHours(visit?.hours ?? "2");
    setNote(visit?.note ?? "");
    setError(null);
  }, [open]);

  const ready =
    jobId !== null &&
    userId !== null &&
    Boolean(day) &&
    isQuantity(hours) &&
    Number(hours) <= 24;

  const submit = () => {
    if (!jobId || !userId) return;
    setError(null);
    const what = { userId, day, hours, note: orNull(note) };
    const done = {
      onSuccess: ({ warnings }: PlannedVisit) => {
        warn(warnings);
        onOpenChange(false);
      },
      onError: (caught: unknown) => setError(explain(caught)),
    };
    if (visit) {
      update.mutate({ visitId: visit.id, input: what }, done);
      return;
    }
    const planned = { ...what, jobId };
    plan.mutate(
      {
        ...planned,
        idempotencyKey: submission.keyFor(JSON.stringify(planned)),
      },
      done,
    );
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={
        visit
          ? t("service:dispatch.editTitle")
          : t("service:dispatch.planTitle")
      }
      description={
        job
          ? `${job.number} · ${job.title}`
          : t("service:dispatch.planDescription")
      }
      submitLabel={
        visit ? t("service:jobs.edit.submit") : t("service:dispatch.plan")
      }
      submitDisabled={!ready}
      pending={plan.isPending || update.isPending}
      error={error}
      onSubmit={submit}
    >
      {!job && (
        <FormField id={id("job")} label={t("service:dispatch.job")}>
          <OptionSelect
            id={id("job")}
            value={jobId}
            onChange={setJobId}
            noneLabel={t("service:dispatch.chooseJob")}
            options={(jobs ?? []).map((one) => ({
              value: one.id,
              label: `${one.number} · ${one.title}`,
            }))}
          />
        </FormField>
      )}
      <FormField id={id("person")} label={t("service:jobs.fields.technician")}>
        <ProjectMemberPicker
          id={id("person")}
          workspaceId={workspaceId}
          value={userId}
          label={t("service:jobs.fields.technician")}
          noneLabel={t("service:dispatch.choosePerson")}
          onChange={setUserId}
        />
      </FormField>
      <div className="grid grid-cols-2 gap-4">
        <FormField id={id("day")} label={t("service:dispatch.day")}>
          <Input
            id={id("day")}
            type="date"
            value={day}
            onChange={(event) => setDay(event.target.value)}
          />
        </FormField>
        <FormField id={id("hours")} label={t("service:jobs.lines.hours")}>
          <QuantityInput
            id={id("hours")}
            value={hours}
            decimals={2}
            onChange={setHours}
          />
        </FormField>
      </div>
      <FormField
        id={id("note")}
        label={t("service:dispatch.note")}
        hint={t("service:dispatch.noteHint")}
      >
        <Input
          id={id("note")}
          maxLength={1_000}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

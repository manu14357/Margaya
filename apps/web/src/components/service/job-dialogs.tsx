import { useNavigate } from "@tanstack/react-router";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { QuantityInput } from "@/components/inventory/pickers";
import { isQuantity } from "@/components/inventory/quantity";
import { PriceInput } from "@/components/purchasing/price";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { trimZeros } from "@/components/purchasing/quote-ui";
import { FormField, orNull } from "@/components/purchasing/supplier-ui";
import { useInvoiceApp } from "@/components/sales/invoice-ui";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type { ServiceJob } from "@/fetchers/service/jobs";
import type { JobMutations } from "@/hooks/mutations/service/use-job-mutations";
import { toast } from "@/lib/toast";
import { typedDecimal } from "@/lib/typed-decimal";
import { JobEditDialog } from "./job-edit-dialog";
import { hoursOf, useJobCall, useJobError } from "./job-ui";

export type JobStep =
  | "edit"
  | "hold"
  | "complete"
  | "cancel"
  | "delete"
  | "invoice";

type DialogProps = {
  workspaceId: string;
  job: ServiceJob;
  mutations: JobMutations;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

const MAX_NOTES = 10_000;

/** The forms behind a job's buttons. */
export function JobDialogs({
  workspaceId,
  job,
  mutations,
  step,
  onStepChange,
}: Omit<DialogProps, "open" | "onOpenChange"> & {
  step: JobStep | null;
  onStepChange: (step: JobStep | null) => void;
}) {
  const props = (name: JobStep) => ({
    workspaceId,
    job,
    mutations,
    open: step === name,
    onOpenChange: (open: boolean) => onStepChange(open ? name : null),
  });
  return (
    <>
      <JobEditDialog {...props("edit")} />
      <HoldDialog {...props("hold")} />
      <CompleteDialog {...props("complete")} />
      <CancelDialog {...props("cancel")} />
      <DeleteDialog {...props("delete")} />
      <InvoiceDialog {...props("invoice")} />
    </>
  );
}

/** The job waits. The reason is for the team; the customer never sees it. */
function HoldDialog({ job, mutations, open, onOpenChange }: DialogProps) {
  const { t } = useTranslation();
  const id = useId();
  const explain = useJobError();
  const { move } = mutations;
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
      title={t("service:jobs.hold.title", { number: job.number })}
      description={t("service:jobs.hold.description")}
      submitLabel={t("service:jobs.actions.hold")}
      pending={move.isPending}
      error={error}
      onSubmit={() => {
        setError(null);
        move.mutate(
          { action: "hold", input: { reason: orNull(reason) } },
          {
            onSuccess: (saved) => {
              if (!saved) toast.success(t("service:floor.queued"));
              onOpenChange(false);
            },
            onError: (caught) => setError(explain(caught)),
          },
        );
      }}
    >
      <FormField id={id} label={t("service:jobs.fields.holdReason")}>
        <Input
          id={id}
          value={reason}
          maxLength={1_000}
          placeholder={t("service:jobs.hold.placeholder")}
          onChange={(event) => setReason(event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

/** Finishes the job: what was found, what was done, who took it over. */
export function CompleteDialog({
  job,
  mutations,
  open,
  onOpenChange,
}: Omit<DialogProps, "workspaceId">) {
  const { t } = useTranslation();
  const id = useId();
  const call = useJobCall();
  const [findings, setFindings] = useState("");
  const [resolution, setResolution] = useState("");
  const [signedByName, setSignedByName] = useState("");
  const [error, setError] = useState<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: filled when the dialog opens, not when the job refetches under it
  useEffect(() => {
    if (!open) return;
    setFindings(job.findings ?? "");
    setResolution(job.resolution ?? "");
    setSignedByName(job.signedByName ?? "");
    setError(null);
  }, [open]);

  const submit = () => {
    setError(null);
    const what = {
      findings: orNull(findings),
      resolution: orNull(resolution),
      // A signed job keeps the name the customer signed with.
      ...(job.signature ? {} : { signedByName: orNull(signedByName) }),
    };
    void call.run(
      what,
      async (extra) => {
        const saved = await mutations.complete.mutateAsync({
          ...what,
          ...extra,
        });
        // Nothing came back: it waits on this device for a connection.
        toast.success(
          saved ? t("service:jobs.toast.completed") : t("service:floor.queued"),
        );
        onOpenChange(false);
      },
      setError,
    );
  };
  return (
    <>
      <FormDialog
        open={open}
        onOpenChange={onOpenChange}
        title={t("service:jobs.complete.title", { number: job.number })}
        description={t("service:jobs.complete.description")}
        submitLabel={t("service:jobs.actions.complete")}
        submitDisabled={!resolution.trim()}
        pending={call.pending}
        error={error}
        onSubmit={submit}
      >
        <FormField
          id={`${id}-findings`}
          label={t("service:jobs.fields.findings")}
          hint={t("service:jobs.complete.findingsHint")}
        >
          <Textarea
            id={`${id}-findings`}
            rows={3}
            maxLength={MAX_NOTES}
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
            required
            maxLength={MAX_NOTES}
            value={resolution}
            onChange={(event) => setResolution(event.target.value)}
          />
        </FormField>
        {!job.signature && (
          <FormField
            id={`${id}-signed`}
            label={t("service:jobs.fields.signedByName")}
            hint={t("service:jobs.complete.signedHint")}
          >
            <Input
              id={`${id}-signed`}
              maxLength={200}
              autoComplete="off"
              value={signedByName}
              onChange={(event) => setSignedByName(event.target.value)}
            />
          </FormField>
        )}
      </FormDialog>
      {call.dialog}
    </>
  );
}

function CancelDialog({ job, mutations, open, onOpenChange }: DialogProps) {
  const { t } = useTranslation();
  const id = useId();
  const call = useJobCall();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setReason("");
    setError(null);
  }, [open]);
  const submit = () => {
    setError(null);
    const what = { reason: orNull(reason) };
    void call.run(
      what,
      async (extra) => {
        await mutations.cancel.mutateAsync({ ...what, ...extra });
        toast.success(t("service:jobs.toast.cancelled"));
        onOpenChange(false);
      },
      setError,
    );
  };
  return (
    <>
      <FormDialog
        open={open}
        onOpenChange={onOpenChange}
        title={t("service:jobs.cancel.title", { number: job.number })}
        description={t("service:jobs.cancel.description")}
        submitLabel={t("service:jobs.actions.cancel")}
        dismissLabel={t("service:jobs.cancel.keep")}
        destructive
        pending={call.pending}
        error={error}
        onSubmit={submit}
      >
        <FormField id={id} label={t("service:jobs.fields.cancelReason")}>
          <Input
            id={id}
            value={reason}
            maxLength={1_000}
            onChange={(event) => setReason(event.target.value)}
          />
        </FormField>
      </FormDialog>
      {call.dialog}
    </>
  );
}

/** For a job made by mistake; anything that was worked on is cancelled. */
function DeleteDialog({
  workspaceId,
  job,
  mutations,
  open,
  onOpenChange,
}: DialogProps) {
  const { t } = useTranslation();
  const id = useId();
  const navigate = useNavigate();
  const explain = useJobError();
  const { remove } = mutations;
  const [trash, setTrash] = useState(true);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setTrash(true);
    setError(null);
  }, [open]);
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("service:jobs.delete.title", { number: job.number })}
      description={t("service:jobs.delete.description")}
      submitLabel={t("service:jobs.actions.delete")}
      destructive
      pending={remove.isPending}
      error={error}
      onSubmit={() => {
        setError(null);
        remove.mutate(trash ? "trash" : "keep", {
          onSuccess: () => {
            toast.success(t("service:jobs.toast.deleted"));
            onOpenChange(false);
            void navigate({
              to: "/dashboard/workspace/$workspaceId/service",
              params: { workspaceId },
              search: { tab: "jobs" },
              replace: true,
            });
          },
          onError: (caught) => setError(explain(caught)),
        });
      }}
    >
      <div className="flex min-h-9 items-center gap-2 pointer-coarse:min-h-11">
        <Switch
          id={id}
          checked={trash}
          onCheckedChange={(checked) => setTrash(Boolean(checked))}
        />
        <Label htmlFor={id} className="font-normal">
          {t("service:jobs.delete.task", { key: job.task.key })}
        </Label>
      </div>
    </FormDialog>
  );
}

/** A draft invoice with the job's price, or its hours, parts and charges. */
function InvoiceDialog({
  workspaceId,
  job,
  mutations,
  open,
  onOpenChange,
}: DialogProps) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const navigate = useNavigate();
  const app = useInvoiceApp(workspaceId);
  const call = useJobCall();
  const fixed = job.billing === "fixed";
  const logged = hoursOf(job.time.billableSeconds);
  const [hours, setHours] = useState("");
  const [rate, setRate] = useState("");
  const [error, setError] = useState<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: filled when the dialog opens
  useEffect(() => {
    if (!open) return;
    setHours(logged);
    setRate(trimZeros(fixed ? job.fixedPrice : job.billRate));
    setError(null);
  }, [open]);

  const before = trimZeros(fixed ? job.fixedPrice : job.billRate);
  const price = typedDecimal(rate);
  const submit = () => {
    setError(null);
    const what = { ...(fixed ? {} : { hours }), locale: i18n.language };
    void call.run(
      [what, price],
      async ({ idempotencyKey }) => {
        if (job.pricesShown && price !== before) {
          await mutations.update.mutateAsync(
            fixed ? { fixedPrice: price || null } : { billRate: price || null },
          );
        }
        const { invoiceId, number } = await mutations.invoice.mutateAsync({
          ...what,
          idempotencyKey,
        });
        toast.success(t("service:jobs.toast.invoiced", { number }));
        onOpenChange(false);
        void navigate({
          to:
            app === "sales"
              ? "/dashboard/workspace/$workspaceId/sales/invoices/$invoiceId"
              : "/dashboard/workspace/$workspaceId/service/invoices/$invoiceId",
          params: { workspaceId, invoiceId },
        });
      },
      setError,
    );
  };
  // An agreed rate or price is the customer's; a missing one can be set.
  const agreed =
    (job.estimate.status === "sent" || job.estimate.status === "approved") &&
    before !== "";
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("service:jobs.invoice.title", { number: job.number })}
      description={
        fixed
          ? t("service:jobs.invoice.fixedDescription")
          : t("service:jobs.invoice.timeDescription")
      }
      submitLabel={t("service:jobs.invoice.submit")}
      submitDisabled={
        (!fixed && !isQuantity(hours, true)) ||
        (job.pricesShown && price !== "" && !isQuantity(price, true))
      }
      pending={call.pending}
      error={error}
      onSubmit={submit}
    >
      {!fixed && (
        <FormField
          id={`${id}-hours`}
          label={t("service:jobs.invoice.hours")}
          hint={
            job.time.seconds > job.time.billableSeconds
              ? t("service:jobs.invoice.hoursHintPart", {
                  total: hoursOf(job.time.seconds),
                  hours: logged,
                })
              : t("service:jobs.invoice.hoursHint", { hours: logged })
          }
        >
          <QuantityInput id={`${id}-hours`} value={hours} onChange={setHours} />
        </FormField>
      )}
      {job.pricesShown && (
        <FormField
          id={`${id}-price`}
          label={
            fixed
              ? t("service:jobs.fields.fixedPrice")
              : t("service:jobs.fields.billRate")
          }
          hint={agreed ? t("service:jobs.invoice.agreed") : undefined}
        >
          <PriceInput
            id={`${id}-price`}
            value={rate}
            currency={job.currency}
            disabled={agreed}
            onChange={setRate}
          />
        </FormField>
      )}
    </FormDialog>
  );
}

import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AddressSelect,
  ContactSelect,
} from "@/components/customers/customer-parts";
import { isQuantity } from "@/components/inventory/quantity";
import { OptionSelect } from "@/components/maintenance/maintenance-common";
import { PriceInput } from "@/components/purchasing/price";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { trimZeros } from "@/components/purchasing/quote-ui";
import { FormField } from "@/components/purchasing/supplier-ui";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type {
  ServiceBilling,
  ServiceCoverage,
  ServiceJob,
  ServiceWorkSite,
  UpdateJobInput,
} from "@/fetchers/service/jobs";
import type { JobMutations } from "@/hooks/mutations/service/use-job-mutations";
import { typedDecimal } from "@/lib/typed-decimal";
import {
  BILLINGS,
  COVERAGES,
  choices,
  useJobError,
  useJobLabels,
  WORK_SITES,
} from "./job-ui";
import { UnitPicker } from "./unit-picker";

type Draft = {
  title: string;
  dueDate: string;
  unitId: string | null;
  contactId: string | null;
  customerSiteId: string | null;
  workSite: ServiceWorkSite;
  coverage: ServiceCoverage;
  coverageReason: string;
  billing: ServiceBilling;
  billRate: string;
  fixedPrice: string;
  customerReference: string;
  problem: string;
};

const draftOf = (job: ServiceJob): Draft => ({
  title: job.title,
  dueDate: job.dueDate ?? "",
  unitId: job.unit?.id ?? null,
  contactId: job.contact?.id ?? null,
  customerSiteId: job.address?.id ?? null,
  workSite: job.workSite,
  coverage: job.coverage,
  coverageReason: "",
  billing: job.billing,
  billRate: trimZeros(job.billRate),
  fixedPrice: trimZeros(job.fixedPrice),
  customerReference: job.customerReference ?? "",
  problem: job.problem ?? "",
});

/** Only what changed is sent, so two people rarely undo each other. */
export function jobChanges(draft: Draft, before: Draft): UpdateJobInput {
  const input: Record<string, unknown> = {};
  for (const key of Object.keys(draft) as (keyof Draft)[]) {
    if (key === "coverageReason" || draft[key] === before[key]) continue;
    const value = draft[key];
    input[key] =
      key === "billRate" || key === "fixedPrice"
        ? typedDecimal(String(value)) || null
        : typeof value === "string"
          ? value.trim() || null
          : value;
  }
  if (input.coverage) input.coverageReason = draft.coverageReason.trim();
  return input as UpdateJobInput;
}

/** What the job is about and what the customer pays for it. */
export function JobEditDialog({
  workspaceId,
  job,
  mutations,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  job: ServiceJob;
  mutations: JobMutations;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const id = (field: string) => `${baseId}-${field}`;
  const labels = useJobLabels();
  const explain = useJobError();
  const { update } = mutations;
  const [before, setBefore] = useState<Draft>(() => draftOf(job));
  const [draft, setDraft] = useState<Draft>(before);
  const [error, setError] = useState<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: filled when the dialog opens; a refetch must not undo typing
  useEffect(() => {
    if (!open) return;
    setBefore(draftOf(job));
    setDraft(draftOf(job));
    setError(null);
  }, [open]);

  const set = (patch: Partial<Draft>) =>
    setDraft((current) => ({ ...current, ...patch }));
  // The customer has seen these terms; "Take back" on the estimate frees them.
  const agreed =
    job.estimate.status === "sent" || job.estimate.status === "approved";
  const covered = draft.coverage !== before.coverage;
  const priceKey = draft.billing === "fixed" ? "fixedPrice" : "billRate";
  const price = typedDecimal(draft[priceKey]);
  const ready =
    Boolean(draft.title.trim()) &&
    (!covered || Boolean(draft.coverageReason.trim())) &&
    (!price || isQuantity(price, true));

  const submit = () => {
    setError(null);
    const input = jobChanges(draft, before);
    if (Object.keys(input).length === 0) {
      onOpenChange(false);
      return;
    }
    update.mutate(input, {
      onSuccess: () => onOpenChange(false),
      onError: (caught) => setError(explain(caught)),
    });
  };

  return (
    <FormDialog
      className="sm:max-w-xl"
      open={open}
      onOpenChange={onOpenChange}
      title={t("service:jobs.edit.title", { number: job.number })}
      submitLabel={t("service:jobs.edit.submit")}
      submitDisabled={!ready}
      pending={update.isPending}
      error={error}
      onSubmit={submit}
    >
      <FormField id={id("title")} label={t("service:jobs.fields.title")}>
        <Input
          id={id("title")}
          maxLength={200}
          value={draft.title}
          onChange={(event) => set({ title: event.target.value })}
        />
      </FormField>
      <FormField id={id("problem")} label={t("service:jobs.fields.problem")}>
        <Textarea
          id={id("problem")}
          rows={3}
          maxLength={10_000}
          value={draft.problem}
          onChange={(event) => set({ problem: event.target.value })}
        />
      </FormField>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField id={id("unit")} label={t("service:jobs.fields.unit")}>
          <UnitPicker
            id={id("unit")}
            workspaceId={workspaceId}
            customerId={job.customer.id}
            value={draft.unitId}
            noneLabel={t("service:jobs.create.noUnit")}
            onChange={(unitId) => set({ unitId })}
          />
        </FormField>
        <FormField id={id("due")} label={t("service:jobs.fields.dueDate")}>
          <Input
            id={id("due")}
            type="date"
            value={draft.dueDate}
            onChange={(event) => set({ dueDate: event.target.value })}
          />
        </FormField>
        <FormField id={id("contact")} label={t("service:jobs.fields.contact")}>
          <ContactSelect
            id={id("contact")}
            workspaceId={workspaceId}
            customerId={job.customer.id}
            value={draft.contactId}
            onChange={(contactId) => set({ contactId })}
          />
        </FormField>
        <FormField id={id("address")} label={t("service:jobs.fields.address")}>
          <AddressSelect
            id={id("address")}
            workspaceId={workspaceId}
            customerId={job.customer.id}
            value={draft.customerSiteId}
            onChange={(customerSiteId) => set({ customerSiteId })}
          />
        </FormField>
        <FormField id={id("site")} label={t("service:jobs.fields.workSite")}>
          <OptionSelect
            id={id("site")}
            value={draft.workSite}
            onChange={(value) =>
              value && set({ workSite: value as ServiceWorkSite })
            }
            options={choices(WORK_SITES, labels.workSite)}
          />
        </FormField>
        <FormField
          id={id("reference")}
          label={t("service:jobs.fields.customerReference")}
        >
          <Input
            id={id("reference")}
            maxLength={200}
            value={draft.customerReference}
            onChange={(event) => set({ customerReference: event.target.value })}
          />
        </FormField>
        <FormField
          id={id("coverage")}
          label={t("service:jobs.fields.coverage")}
          hint={agreed ? t("service:jobs.edit.agreed") : undefined}
        >
          <OptionSelect
            id={id("coverage")}
            value={draft.coverage}
            disabled={agreed}
            onChange={(value) =>
              value && set({ coverage: value as ServiceCoverage })
            }
            options={choices(COVERAGES, labels.coverage)}
          />
        </FormField>
        {covered && (
          <FormField
            id={id("reason")}
            label={t("service:jobs.fields.coverageReason")}
          >
            <Input
              id={id("reason")}
              maxLength={1_000}
              required
              value={draft.coverageReason}
              onChange={(event) => set({ coverageReason: event.target.value })}
            />
          </FormField>
        )}
        {draft.coverage === "billable" && (
          <>
            <FormField
              id={id("billing")}
              label={t("service:jobs.fields.billing")}
            >
              <OptionSelect
                id={id("billing")}
                value={draft.billing}
                disabled={agreed}
                onChange={(value) =>
                  value && set({ billing: value as ServiceBilling })
                }
                options={choices(BILLINGS, labels.billing)}
              />
            </FormField>
            {job.pricesShown && (
              <FormField
                id={id("price")}
                label={
                  draft.billing === "fixed"
                    ? t("service:jobs.fields.fixedPrice")
                    : t("service:jobs.fields.billRate")
                }
              >
                <PriceInput
                  id={id("price")}
                  value={draft[priceKey]}
                  currency={job.currency}
                  disabled={agreed && before[priceKey] !== ""}
                  onChange={(value) => set({ [priceKey]: value })}
                />
              </FormField>
            )}
          </>
        )}
      </div>
    </FormDialog>
  );
}

import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { ContactSelect } from "@/components/customers/customer-parts";
import { CustomerPicker } from "@/components/customers/customer-picker";
import { useCustomerError } from "@/components/customers/customer-ui";
import { useSubmissionKey } from "@/components/inventory/count-errors";
import { OptionSelect } from "@/components/maintenance/maintenance-common";
import { PriceInput } from "@/components/purchasing/price";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormField, orNull } from "@/components/purchasing/supplier-ui";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { Opportunity, PipelineStage } from "@/fetchers/sales/pipeline";
import {
  useCreateOpportunity,
  useDecideOpportunity,
  useUpdateOpportunity,
} from "@/hooks/mutations/sales/use-pipeline-mutations";
import { useCompanyProfile } from "@/hooks/queries/company-profile/use-company-profile";
import { useSalesReasonOptions } from "@/hooks/queries/sales/use-quotes";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import { typedDecimal } from "@/lib/typed-decimal";

type Draft = {
  title: string;
  stage: string | null;
  customerId: string | null;
  contactId: string | null;
  value: string;
  currency: string;
  expectedCloseOn: string;
};

const draftOf = (deal?: Opportunity, customerId?: string | null): Draft => ({
  title: deal?.title ?? "",
  stage: null,
  customerId: deal?.customer?.id ?? customerId ?? null,
  contactId: deal?.contact?.id ?? null,
  value: deal?.value ?? "",
  currency: deal?.currency ?? "",
  expectedCloseOn: deal?.expectedCloseOn ?? "",
});

/**
 * A new deal, or the customer, value and close date of one. Its title, text
 * and people belong to the task.
 */
export function OpportunityDialog({
  workspaceId,
  deal,
  stages = [],
  customerId,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  deal?: Opportunity;
  /** Where a new one can start. */
  stages?: readonly PipelineStage[];
  customerId?: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const id = (field: string) => `${baseId}-${field}`;
  const explain = useCustomerError();
  const { canReadSalesPrices, canReadCustomers } = useWorkspacePermission();
  const seesPrices = canReadSalesPrices();
  const profile = useCompanyProfile(workspaceId, open);
  const create = useCreateOpportunity(workspaceId);
  const update = useUpdateOpportunity(workspaceId, deal?.taskId ?? "");
  const submission = useSubmissionKey();
  const [draft, setDraft] = useState(() => draftOf(deal, customerId));
  const [error, setError] = useState<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: refilled when the dialog opens, not when the record refetches under it
  useEffect(() => {
    if (!open) return;
    submission.settle();
    setDraft(draftOf(deal, customerId));
    setError(null);
  }, [open]);

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));
  const currency = draft.currency || profile.data?.currency || "";
  const starts = stages.filter((stage) => stage.outcome === "open");

  const submit = () => {
    setError(null);
    const facts = {
      customerId: draft.customerId,
      contactId: draft.contactId,
      expectedCloseOn: draft.expectedCloseOn || null,
      ...(seesPrices
        ? {
            value: orNull(typedDecimal(draft.value)),
            ...(draft.currency
              ? { currency: draft.currency.toUpperCase() }
              : {}),
          }
        : {}),
    };
    const done = {
      onSuccess: () => {
        submission.settle();
        onOpenChange(false);
      },
      onError: (caught: unknown) => setError(explain(caught)),
    };
    if (deal) {
      update.mutate(facts, done);
      return;
    }
    const input = {
      title: draft.title.trim(),
      ...(draft.stage ? { stage: draft.stage } : {}),
      ...facts,
    };
    create.mutate(
      {
        ...input,
        idempotencyKey: submission.keyFor(JSON.stringify(input)),
      },
      done,
    );
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={
        deal
          ? t("sales:pipeline.form.editTitle")
          : t("sales:pipeline.form.newTitle")
      }
      description={deal ? deal.title : t("sales:pipeline.form.newDescription")}
      submitLabel={
        deal ? t("customers:form.save") : t("sales:pipeline.form.create")
      }
      submitDisabled={!deal && !draft.title.trim()}
      pending={create.isPending || update.isPending}
      error={error}
      onSubmit={submit}
    >
      {!deal && (
        <FormField id={id("title")} label={t("sales:pipeline.form.name")}>
          <Input
            id={id("title")}
            required
            autoFocus
            maxLength={500}
            autoComplete="off"
            placeholder={t("sales:pipeline.form.nameExample")}
            value={draft.title}
            onChange={(event) => set("title", event.target.value)}
          />
        </FormField>
      )}
      {canReadCustomers() && (
        <FormField id={id("customer")} label={t("sales:pipeline.customer")}>
          <CustomerPicker
            id={id("customer")}
            className="w-full"
            workspaceId={workspaceId}
            value={draft.customerId}
            noneLabel={t("sales:pipeline.form.noCustomer")}
            allowCreate
            onChange={(next, customer) =>
              setDraft((current) => ({
                ...current,
                customerId: next,
                // Another customer: the old contact has nothing to do with it.
                contactId: null,
                currency:
                  !current.value && customer?.currency
                    ? customer.currency
                    : current.currency,
              }))
            }
          />
        </FormField>
      )}
      {draft.customerId && canReadCustomers() && (
        <FormField id={id("contact")} label={t("customers:fields.contact")}>
          <ContactSelect
            id={id("contact")}
            workspaceId={workspaceId}
            customerId={draft.customerId}
            value={draft.contactId}
            onChange={(contactId) => set("contactId", contactId)}
          />
        </FormField>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        {seesPrices && (
          <FormField id={id("value")} label={t("sales:pipeline.value")}>
            <PriceInput
              id={id("value")}
              value={draft.value}
              currency={currency}
              onChange={(value) => set("value", value)}
            />
          </FormField>
        )}
        {seesPrices && (
          <FormField id={id("currency")} label={t("customers:fields.currency")}>
            <Input
              id={id("currency")}
              className="uppercase"
              maxLength={3}
              autoComplete="off"
              placeholder={currency}
              value={draft.currency}
              onChange={(event) => set("currency", event.target.value.trim())}
            />
          </FormField>
        )}
        <FormField id={id("close")} label={t("sales:pipeline.expectedClose")}>
          <Input
            id={id("close")}
            type="date"
            value={draft.expectedCloseOn}
            onChange={(event) => set("expectedCloseOn", event.target.value)}
          />
        </FormField>
        {!deal && starts.length > 1 && (
          <FormField id={id("stage")} label={t("sales:pipeline.stage")}>
            <OptionSelect
              id={id("stage")}
              value={draft.stage ?? starts[0]?.slug ?? null}
              options={starts.map((stage) => ({
                value: stage.slug,
                label: stage.name,
              }))}
              onChange={(stage) => set("stage", stage)}
            />
          </FormField>
        )}
      </div>
    </FormDialog>
  );
}

/** Why a deal was lost. Both fields may stay empty. */
export function LostDialog({
  workspaceId,
  deal,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  deal: Opportunity;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const explain = useCustomerError();
  const reasons = useSalesReasonOptions(workspaceId, "lost", open);
  const decide = useDecideOpportunity(workspaceId, deal.taskId);
  const [reasonId, setReasonId] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setReasonId(null);
    setNote("");
    setError(null);
  }, [open]);

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      className="sm:max-w-md"
      title={t("sales:pipeline.lost.title")}
      description={deal.title}
      submitLabel={t("sales:pipeline.markLost")}
      pending={decide.isPending}
      error={error}
      onSubmit={() => {
        setError(null);
        decide.mutate(
          { outcome: "lost", lostReasonId: reasonId, lostNote: orNull(note) },
          {
            onSuccess: () => {
              toast.success(t("sales:pipeline.markedLost"));
              onOpenChange(false);
            },
            onError: (caught) =>
              setError(explain(caught, t("sales:pipeline.moveFailed"))),
          },
        );
      }}
    >
      {(reasons.data?.length ?? 0) > 0 && (
        <FormField
          id={`${baseId}-reason`}
          label={t("sales:pipeline.lost.reason")}
        >
          <OptionSelect
            id={`${baseId}-reason`}
            value={reasonId}
            noneLabel={t("sales:pipeline.lost.noReason")}
            options={reasons.data ?? []}
            onChange={setReasonId}
          />
        </FormField>
      )}
      <FormField id={`${baseId}-note`} label={t("sales:pipeline.lost.note")}>
        <Textarea
          id={`${baseId}-note`}
          value={note}
          rows={3}
          maxLength={2_000}
          onChange={(event) => setNote(event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

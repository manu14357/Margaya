import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { AiWords } from "@/components/ai-commercial/ai-words";
import { useEditConflict } from "@/components/app-record/edit-conflict";
import { PreflightDialog } from "@/components/app-record/preflight-dialog";
import {
  AddressSelect,
  ContactSelect,
} from "@/components/customers/customer-parts";
import { CustomerPicker } from "@/components/customers/customer-picker";
import { useAskedSave } from "@/components/customers/customer-ui";
import { OptionSelect } from "@/components/maintenance/maintenance-common";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { trimZeros } from "@/components/purchasing/quote-ui";
import { FormField } from "@/components/purchasing/supplier-ui";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { Quote, UpdateQuoteInput } from "@/fetchers/sales/quotes";
import { getQuote } from "@/fetchers/sales/quotes";
import type { QuoteMutations } from "@/hooks/mutations/sales/use-quote-mutations";
import { useGetActiveWorkspaceUsers } from "@/hooks/queries/workspace-users/use-get-active-workspace-users";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import { typedDecimal } from "@/lib/typed-decimal";
import { can, useQuoteError, useQuoteName, useQuoteProblem } from "./quote-ui";

const draftOf = (quote: Quote) => ({
  customerId: quote.customer.id as string | null,
  contactId: quote.contact?.id ?? null,
  shipToId: quote.shipTo?.id ?? null,
  billToId: quote.billTo?.id ?? null,
  reference: quote.reference ?? "",
  expiresOn: quote.expiresOn ?? "",
  currency: quote.currency,
  taxPercent: trimZeros(quote.taxPercent),
  ownerId: quote.owner?.id ?? null,
  terms: quote.terms ?? "",
  customerNotes: quote.customerNotes ?? "",
  internalNotes: quote.internalNotes ?? "",
});
type Draft = ReturnType<typeof draftOf>;

/** Only what was changed, as the API takes it; "" clears a field. */
export function quotePatch(before: Draft, now: Draft): UpdateQuoteInput {
  const patch: Record<string, string | null> = {};
  for (const key of Object.keys(now) as (keyof Draft)[]) {
    const value = now[key];
    if (value === before[key]) continue;
    if (key === "currency") {
      patch[key] = (value ?? "").trim().toUpperCase();
    } else if (key === "taxPercent") {
      patch[key] = typedDecimal(value ?? "") || "0";
    } else if (key === "customerId") {
      if (value) patch[key] = value;
    } else {
      patch[key] = value?.trim() || null;
    }
  }
  // Another customer brings its own contact and addresses.
  if (patch.customerId) {
    for (const key of ["contactId", "shipToId", "billToId"]) {
      if (patch[key] === null) delete patch[key];
    }
  }
  return patch;
}

/** A draft's details; on a sent quote only who looks after it and our notes. */
export function QuoteEditDialog({
  workspaceId,
  quote,
  update,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  quote: Quote;
  update: QuoteMutations["update"];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const id = (field: string) => `${baseId}-${field}`;
  const nameOf = useQuoteName();
  const describe = useQuoteProblem();
  const explain = useQuoteError();
  const { canReadCustomers } = useWorkspacePermission();
  const { data: members } = useGetActiveWorkspaceUsers(workspaceId);
  const [before, setBefore] = useState<Draft>(() => draftOf(quote));
  const [draft, setDraft] = useState<Draft>(before);
  const [error, setError] = useState<string | null>(null);
  const others = useEditConflict();
  const asked = useAskedSave<Quote>((caught) => {
    if (others.late(caught, () => void submit())) return;
    setError(explain(caught));
  });

  // biome-ignore lint/correctness/useExhaustiveDependencies: refilled when the dialog opens, not when the quote refetches under it
  useEffect(() => {
    if (!open) return;
    const fresh = draftOf(quote);
    setBefore(fresh);
    setDraft(fresh);
    setError(null);
  }, [open]);

  const editable = can(quote, "edit");
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));

  const submit = async () => {
    const patch = quotePatch(before, draft);
    if (Object.keys(patch).length === 0) {
      onOpenChange(false);
      return;
    }
    setError(null);
    const met = await others.check(before, draft, async () => {
      const now = await getQuote({ workspaceId, quoteId: quote.id });
      return { form: draftOf(now), updatedAt: now.updatedAt };
    });
    if (met) {
      setBefore(met.latest);
      setDraft(met.draft);
      setError(met.message);
      return;
    }
    void asked.save(async (acknowledgedWarnings) => {
      const saved = await update.mutateAsync({
        ...patch,
        readAt: others.readAt(),
        acknowledgedWarnings,
      });
      toast.success(t("sales:quotes.toast.saved"));
      onOpenChange(false);
      return saved;
    });
  };

  const owners = (members?.members ?? []).map((member) => ({
    value: member.userId,
    label: member.user?.name ?? member.userId,
  }));
  // Someone who left the workspace keeps their name here.
  if (
    quote.owner &&
    !owners.some((option) => option.value === quote.owner?.id)
  ) {
    owners.push({ value: quote.owner.id, label: quote.owner.name });
  }
  const owner = (
    <FormField id={id("owner")} label={t("sales:quotes.fields.owner")}>
      <OptionSelect
        id={id("owner")}
        value={draft.ownerId}
        onChange={(value) => set("ownerId", value)}
        noneLabel={t("sales:quotes.form.noOwner")}
        options={owners}
      />
    </FormField>
  );
  const area = (
    field: "terms" | "customerNotes" | "internalNotes",
    label: string,
    hint: string,
  ) => (
    <FormField id={id(field)} label={label} hint={hint}>
      <Textarea
        id={id(field)}
        rows={2}
        maxLength={5_000}
        value={draft[field]}
        onChange={(event) => set(field, event.target.value)}
      />
    </FormField>
  );

  return (
    <>
      <FormDialog
        className="sm:max-w-xl"
        open={open}
        onOpenChange={onOpenChange}
        title={t("sales:quotes.form.title", { quote: nameOf(quote) })}
        description={editable ? undefined : t("sales:quotes.form.sentNote")}
        submitLabel={t("sales:quotes.form.save")}
        pending={others.checking || update.isPending}
        error={error}
        onSubmit={() => void submit()}
      >
        {editable && (
          <>
            {quote.revision === 0 && canReadCustomers() && (
              <FormField
                id={id("customer")}
                label={t("sales:quotes.fields.customer")}
              >
                <CustomerPicker
                  id={id("customer")}
                  className="w-full"
                  workspaceId={workspaceId}
                  value={draft.customerId}
                  onChange={(customerId) =>
                    customerId &&
                    // Another customer has its own people and addresses.
                    setDraft((current) => ({
                      ...current,
                      customerId,
                      contactId: null,
                      shipToId: null,
                      billToId: null,
                    }))
                  }
                />
              </FormField>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              {canReadCustomers() && (
                <>
                  <FormField
                    id={id("contact")}
                    label={t("sales:quotes.fields.contact")}
                  >
                    <ContactSelect
                      id={id("contact")}
                      workspaceId={workspaceId}
                      customerId={draft.customerId}
                      value={draft.contactId}
                      onChange={(value) => set("contactId", value)}
                    />
                  </FormField>
                  <FormField
                    id={id("reference")}
                    label={t("sales:quotes.fields.reference")}
                  >
                    <Input
                      id={id("reference")}
                      value={draft.reference}
                      maxLength={200}
                      autoComplete="off"
                      onChange={(event) => set("reference", event.target.value)}
                    />
                  </FormField>
                  <FormField
                    id={id("shipTo")}
                    label={t("sales:quotes.fields.shipTo")}
                  >
                    <AddressSelect
                      id={id("shipTo")}
                      kind="ship_to"
                      workspaceId={workspaceId}
                      customerId={draft.customerId}
                      value={draft.shipToId}
                      onChange={(value) => set("shipToId", value)}
                    />
                  </FormField>
                  <FormField
                    id={id("billTo")}
                    label={t("sales:quotes.fields.billTo")}
                  >
                    <AddressSelect
                      id={id("billTo")}
                      kind="bill_to"
                      workspaceId={workspaceId}
                      customerId={draft.customerId}
                      value={draft.billToId}
                      onChange={(value) => set("billToId", value)}
                    />
                  </FormField>
                </>
              )}
              <FormField
                id={id("expires")}
                label={t("sales:quotes.fields.expiresOn")}
                hint={t("sales:quotes.form.expiresHint", {
                  count: quote.validDays,
                })}
              >
                <Input
                  id={id("expires")}
                  type="date"
                  value={draft.expiresOn}
                  onChange={(event) => set("expiresOn", event.target.value)}
                />
              </FormField>
              {owner}
              <FormField
                id={id("currency")}
                label={t("sales:quotes.fields.currency")}
                hint={t("sales:quotes.form.currencyHint")}
              >
                <Input
                  id={id("currency")}
                  value={draft.currency}
                  maxLength={3}
                  required
                  autoComplete="off"
                  className="uppercase"
                  onChange={(event) => set("currency", event.target.value)}
                />
              </FormField>
              {!quote.pricesHidden && (
                <FormField
                  id={id("tax")}
                  label={t("sales:quotes.form.tax")}
                  hint={t("sales:quotes.form.taxHint")}
                >
                  <Input
                    id={id("tax")}
                    inputMode="decimal"
                    value={draft.taxPercent}
                    maxLength={7}
                    autoComplete="off"
                    onChange={(event) => set("taxPercent", event.target.value)}
                  />
                </FormField>
              )}
            </div>
            {area(
              "terms",
              t("sales:quotes.fields.terms"),
              t("sales:quotes.form.termsHint"),
            )}
            {area(
              "customerNotes",
              t("sales:quotes.fields.customerNotes"),
              t("sales:quotes.form.customerNotesHint"),
            )}
            <AiWords
              workspaceId={workspaceId}
              app="sales"
              topic={{ kind: "quote_scope", quoteId: quote.id }}
              label={t("ai:commercial.draftScope")}
              // Below what is already there: a draft never wipes a note.
              onUse={(scope) =>
                set(
                  "customerNotes",
                  [draft.customerNotes.trim(), scope]
                    .filter(Boolean)
                    .join("\n\n")
                    .slice(0, 5_000),
                )
              }
            />
          </>
        )}
        {!editable && owner}
        {area(
          "internalNotes",
          t("sales:quotes.fields.internalNotes"),
          t("sales:quotes.form.internalNotesHint"),
        )}
      </FormDialog>
      <PreflightDialog {...asked.dialogProps} describe={describe} />
    </>
  );
}

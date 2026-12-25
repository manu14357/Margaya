import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AddressSelect,
  ContactSelect,
} from "@/components/customers/customer-parts";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { trimZeros } from "@/components/purchasing/quote-ui";
import { FormField, orNull } from "@/components/purchasing/supplier-ui";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { Invoice } from "@/fetchers/sales/invoices";
import type { InvoiceMutations } from "@/hooks/mutations/sales/use-invoice-mutations";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import { typedDecimal } from "@/lib/typed-decimal";
import { useInvoiceError } from "./invoice-ui";

const draftOf = (invoice: Invoice) => ({
  contactId: invoice.contact?.id ?? null,
  billToId: invoice.billToId,
  customerPo: invoice.customerPo ?? "",
  currency: invoice.currency,
  taxPercent: trimZeros(invoice.taxPercent),
  invoiceDate: invoice.invoiceDate,
  dueDate: invoice.dueDate,
  terms: invoice.terms ?? "",
  customerNotes: invoice.customerNotes ?? "",
});
type Draft = ReturnType<typeof draftOf>;

/** Changes what a draft invoice says as a whole; its lines have their own. */
export function InvoiceEditDialog({
  workspaceId,
  invoice,
  update,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  invoice: Invoice;
  update: InvoiceMutations["update"];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const id = (field: string) => `${baseId}-${field}`;
  const explain = useInvoiceError();
  const { canReadCustomers } = useWorkspacePermission();
  const [draft, setDraft] = useState(() => draftOf(invoice));
  const [error, setError] = useState<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: refilled when the dialog opens, not when the invoice refetches under it
  useEffect(() => {
    if (!open) return;
    setDraft(draftOf(invoice));
    setError(null);
  }, [open]);

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));
  const before = draftOf(invoice);
  const currency = draft.currency.trim().toUpperCase();

  const submit = () => {
    if (!/^[A-Z]{3}$/.test(currency)) {
      setError(t("sales:invoices.edit.currencyInvalid"));
      return;
    }
    if (draft.dueDate && draft.dueDate < draft.invoiceDate) {
      setError(t("sales:invoices.edit.dueTooEarly"));
      return;
    }
    const taxPercent = typedDecimal(draft.taxPercent) || "0";
    const now = { ...draft, currency, taxPercent };
    const changed = <K extends keyof Draft, Value>(key: K, value: Value) =>
      now[key] === before[key] ? {} : { [key]: value };
    setError(null);
    update.mutate(
      {
        ...changed("contactId", draft.contactId),
        ...changed("billToId", draft.billToId),
        ...changed("customerPo", orNull(draft.customerPo)),
        ...changed("currency", currency),
        ...changed("taxPercent", taxPercent),
        ...changed("invoiceDate", draft.invoiceDate),
        // Left alone, it moves with the invoice date.
        ...(draft.dueDate ? changed("dueDate", draft.dueDate) : {}),
        ...changed("terms", orNull(draft.terms)),
        ...changed("customerNotes", orNull(draft.customerNotes)),
      },
      {
        onSuccess: () => {
          toast.success(t("sales:invoices.toast.saved"));
          onOpenChange(false);
        },
        onError: (caught) => setError(explain(caught)),
      },
    );
  };

  const day = (
    field: "invoiceDate" | "dueDate",
    label: string,
    hint?: string,
  ) => (
    <FormField id={id(field)} label={label} hint={hint}>
      <Input
        id={id(field)}
        type="date"
        required={field === "invoiceDate"}
        value={draft[field]}
        onChange={(event) => set(field, event.target.value)}
      />
    </FormField>
  );

  return (
    <FormDialog
      className="sm:max-w-xl"
      open={open}
      onOpenChange={onOpenChange}
      title={t("sales:invoices.edit.title", { number: invoice.number })}
      submitLabel={t("sales:invoices.edit.save")}
      submitDisabled={!draft.invoiceDate}
      pending={update.isPending}
      error={error}
      onSubmit={submit}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {canReadCustomers() && (
          <>
            <FormField
              id={id("contact")}
              label={t("sales:invoices.fields.contact")}
            >
              <ContactSelect
                id={id("contact")}
                workspaceId={workspaceId}
                customerId={invoice.customer.id}
                value={draft.contactId}
                onChange={(value) => set("contactId", value)}
              />
            </FormField>
            <FormField
              id={id("bill-to")}
              label={t("sales:invoices.fields.billTo")}
            >
              <AddressSelect
                id={id("bill-to")}
                kind="bill_to"
                workspaceId={workspaceId}
                customerId={invoice.customer.id}
                value={draft.billToId}
                onChange={(value) => set("billToId", value)}
              />
            </FormField>
          </>
        )}
        {day("invoiceDate", t("sales:invoices.fields.invoiceDate"))}
        {day(
          "dueDate",
          t("sales:invoices.fields.dueDate"),
          t("sales:invoices.edit.dueHint"),
        )}
        <FormField
          id={id("po")}
          label={
            invoice.kind === "credit_note"
              ? t("sales:invoices.fields.creditReference")
              : t("sales:invoices.fields.customerPo")
          }
        >
          <Input
            id={id("po")}
            value={draft.customerPo}
            maxLength={200}
            autoComplete="off"
            onChange={(event) => set("customerPo", event.target.value)}
          />
        </FormField>
        <div className="grid grid-cols-2 gap-4">
          <FormField id={id("tax")} label={t("sales:invoices.edit.taxPercent")}>
            <Input
              id={id("tax")}
              inputMode="decimal"
              value={draft.taxPercent}
              maxLength={10}
              autoComplete="off"
              onChange={(event) => set("taxPercent", event.target.value)}
            />
          </FormField>
          <FormField
            id={id("currency")}
            label={t("sales:invoices.fields.currency")}
            // An order's invoice keeps the order's currency.
          >
            <Input
              id={id("currency")}
              value={draft.currency}
              maxLength={3}
              autoComplete="off"
              className="uppercase"
              disabled={invoice.order !== null}
              onChange={(event) => set("currency", event.target.value)}
            />
          </FormField>
        </div>
      </div>
      <FormField id={id("terms")} label={t("sales:invoices.fields.terms")}>
        <Textarea
          id={id("terms")}
          rows={2}
          maxLength={5_000}
          value={draft.terms}
          onChange={(event) => set("terms", event.target.value)}
        />
      </FormField>
      <FormField
        id={id("notes")}
        label={t("sales:invoices.fields.customerNotes")}
        hint={t("sales:invoices.edit.notesHint")}
      >
        <Textarea
          id={id("notes")}
          rows={2}
          maxLength={5_000}
          value={draft.customerNotes}
          onChange={(event) => set("customerNotes", event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

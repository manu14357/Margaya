import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormField, orNull } from "@/components/purchasing/supplier-ui";
import { Input } from "@/components/ui/input";
import type { Invoice } from "@/fetchers/sales/invoices";
import type { InvoiceMutations } from "@/hooks/mutations/sales/use-invoice-mutations";
import { todayIso } from "@/lib/costing/money";
import { toast } from "@/lib/toast";
import { useInvoiceError } from "./invoice-ui";

/** The money came: on which day, and a note such as the payment's reference. */
export function InvoicePayDialog({
  invoice,
  pay,
  open,
  onOpenChange,
}: {
  invoice: Invoice;
  pay: InvoiceMutations["pay"];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const explain = useInvoiceError();
  const [paidOn, setPaidOn] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setPaidOn(todayIso());
    setNote("");
    setError(null);
  }, [open]);

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("sales:invoices.pay.title", { number: invoice.number })}
      description={
        invoice.kind === "credit_note"
          ? t("sales:invoices.pay.creditDescription")
          : t("sales:invoices.pay.description")
      }
      submitLabel={t("sales:invoices.actions.pay")}
      pending={pay.isPending}
      error={error}
      onSubmit={() => {
        setError(null);
        pay.mutate(
          {
            // Today is the workspace's day, which the API knows.
            ...(paidOn && paidOn !== todayIso() ? { paidOn } : {}),
            note: orNull(note),
          },
          {
            onSuccess: () => {
              toast.success(t("sales:invoices.toast.paid"));
              onOpenChange(false);
            },
            onError: (caught) => setError(explain(caught)),
          },
        );
      }}
    >
      <FormField id={`${baseId}-day`} label={t("sales:invoices.pay.day")}>
        <Input
          id={`${baseId}-day`}
          type="date"
          max={todayIso()}
          value={paidOn}
          onChange={(event) => setPaidOn(event.target.value)}
        />
      </FormField>
      <FormField
        id={`${baseId}-note`}
        label={t("sales:invoices.pay.note")}
        hint={t("sales:invoices.pay.noteHint")}
      >
        <Input
          id={`${baseId}-note`}
          value={note}
          maxLength={500}
          autoComplete="off"
          onChange={(event) => setNote(event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

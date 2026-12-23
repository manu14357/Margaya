import { useNavigate } from "@tanstack/react-router";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { PreflightDialog } from "@/components/app-record/preflight-dialog";
import { CustomerPicker } from "@/components/customers/customer-picker";
import { useAskedSave } from "@/components/customers/customer-ui";
import { useSubmissionKey } from "@/components/inventory/count-errors";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormField, orNull } from "@/components/purchasing/supplier-ui";
import { Input } from "@/components/ui/input";
import type { CreatedQuote } from "@/fetchers/sales/quotes";
import { useCreateQuote } from "@/hooks/mutations/sales/use-quote-mutations";
import { toast } from "@/lib/toast";
import { useQuoteError, useQuoteProblem } from "./quote-ui";

/**
 * Starts a draft for a customer and opens it; from an opportunity or a
 * request, the quote stays tied to that task. The customer's contact,
 * addresses, currency and tax come along, lines follow on the quote's page.
 */
export function QuoteCreateDialog({
  workspaceId,
  open,
  onOpenChange,
  customerId: initialCustomer,
  opportunityTaskId,
  requestTaskId,
}: {
  workspaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  customerId?: string | null;
  opportunityTaskId?: string;
  requestTaskId?: string;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const navigate = useNavigate();
  const create = useCreateQuote(workspaceId);
  const describe = useQuoteProblem();
  const explain = useQuoteError();
  const [customerId, setCustomerId] = useState<string | null>(null);
  const [reference, setReference] = useState("");
  const [expiresOn, setExpiresOn] = useState("");
  const [error, setError] = useState<string | null>(null);
  const submission = useSubmissionKey();
  const asked = useAskedSave<CreatedQuote>((caught) =>
    setError(explain(caught)),
  );

  useEffect(() => {
    if (!open) return;
    submission.settle();
    setCustomerId(initialCustomer ?? null);
    setReference("");
    setExpiresOn("");
    setError(null);
  }, [open, initialCustomer, submission]);

  const submit = () => {
    if (!customerId) return;
    setError(null);
    const what = {
      customerId,
      reference: orNull(reference),
      expiresOn: expiresOn || null,
      ...(opportunityTaskId ? { opportunityTaskId } : {}),
      ...(requestTaskId ? { requestTaskId } : {}),
      lines: [],
    };
    void asked.save(async (acknowledgedWarnings) => {
      const quote = await create.mutateAsync({
        ...what,
        acknowledgedWarnings,
        idempotencyKey: submission.keyFor(JSON.stringify(what)),
      });
      toast.success(t("sales:quotes.toast.created", { number: quote.number }));
      onOpenChange(false);
      void navigate({
        to: "/dashboard/workspace/$workspaceId/sales/quotes/$quoteId",
        params: { workspaceId, quoteId: quote.id },
      });
      return quote;
    });
  };

  return (
    <>
      <FormDialog
        open={open}
        onOpenChange={onOpenChange}
        title={t("sales:quotes.create.title")}
        description={t("sales:quotes.create.description")}
        submitLabel={t("sales:quotes.create.submit")}
        submitDisabled={!customerId}
        pending={create.isPending}
        error={error}
        onSubmit={submit}
      >
        <FormField
          id={`${baseId}-customer`}
          label={t("sales:quotes.fields.customer")}
        >
          <CustomerPicker
            id={`${baseId}-customer`}
            className="w-full"
            workspaceId={workspaceId}
            value={customerId}
            allowCreate
            onChange={(next) => setCustomerId(next)}
          />
        </FormField>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            id={`${baseId}-reference`}
            label={t("sales:quotes.fields.reference")}
          >
            <Input
              id={`${baseId}-reference`}
              value={reference}
              maxLength={200}
              autoComplete="off"
              onChange={(event) => setReference(event.target.value)}
            />
          </FormField>
          <FormField
            id={`${baseId}-expires`}
            label={t("sales:quotes.fields.expiresOn")}
            hint={t("sales:quotes.create.expiresHint")}
          >
            <Input
              id={`${baseId}-expires`}
              type="date"
              value={expiresOn}
              onChange={(event) => setExpiresOn(event.target.value)}
            />
          </FormField>
        </div>
      </FormDialog>
      <PreflightDialog {...asked.dialogProps} describe={describe} />
    </>
  );
}

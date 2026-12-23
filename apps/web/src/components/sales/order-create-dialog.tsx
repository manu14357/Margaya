import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { CustomerPicker } from "@/components/customers/customer-picker";
import { useSubmissionKey } from "@/components/inventory/count-errors";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormField, orNull } from "@/components/purchasing/supplier-ui";
import { Input } from "@/components/ui/input";
import type { CreatedSalesOrder } from "@/fetchers/sales/orders";
import { useCreateSalesOrder } from "@/hooks/mutations/sales/use-sales-order-mutations";
import { toast } from "@/lib/toast";
import { useSalesOrderError } from "./order-ui";

/**
 * Starts a draft for a customer. Their contact, addresses, currency, tax and
 * terms come along; lines follow on the order's page.
 */
export function SalesOrderCreateDialog({
  workspaceId,
  customerId: startCustomerId,
  open,
  onOpenChange,
  onCreated,
}: {
  workspaceId: string;
  customerId?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (order: CreatedSalesOrder) => void;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const explain = useSalesOrderError();
  const create = useCreateSalesOrder(workspaceId);
  const [customerId, setCustomerId] = useState<string | null>(null);
  const [customerPo, setCustomerPo] = useState("");
  const [promisedDate, setPromisedDate] = useState("");
  const [error, setError] = useState<string | null>(null);
  // A second press answers with the same draft; a changed form makes its own.
  const submission = useSubmissionKey();

  // biome-ignore lint/correctness/useExhaustiveDependencies: a fresh form each time the dialog opens
  useEffect(() => {
    if (!open) return;
    submission.settle();
    setCustomerId(startCustomerId ?? null);
    setCustomerPo("");
    setPromisedDate("");
    setError(null);
  }, [open]);

  const submit = () => {
    if (!customerId) return;
    setError(null);
    const what = {
      customerId,
      customerPo: orNull(customerPo),
      promisedDate: promisedDate || null,
      lines: [],
    };
    create.mutate(
      { ...what, idempotencyKey: submission.keyFor(JSON.stringify(what)) },
      {
        onSuccess: (order) => {
          submission.settle();
          toast.success(
            t("sales:orders.toast.created", { number: order.number }),
          );
          onOpenChange(false);
          onCreated(order);
        },
        onError: (caught) => setError(explain(caught)),
      },
    );
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("sales:orders.new")}
      description={t("sales:orders.create.description")}
      submitLabel={t("sales:orders.create.submit")}
      submitDisabled={!customerId}
      pending={create.isPending}
      error={error}
      onSubmit={submit}
    >
      <FormField
        id={`${baseId}-customer`}
        label={t("sales:orders.fields.customer")}
      >
        <CustomerPicker
          id={`${baseId}-customer`}
          workspaceId={workspaceId}
          value={customerId}
          allowCreate
          onChange={setCustomerId}
        />
      </FormField>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          id={`${baseId}-po`}
          label={t("sales:orders.fields.customerPo")}
        >
          <Input
            id={`${baseId}-po`}
            value={customerPo}
            maxLength={200}
            autoComplete="off"
            onChange={(event) => setCustomerPo(event.target.value)}
          />
        </FormField>
        <FormField
          id={`${baseId}-promised`}
          label={t("sales:orders.fields.promisedDate")}
        >
          <Input
            id={`${baseId}-promised`}
            type="date"
            value={promisedDate}
            onChange={(event) => setPromisedDate(event.target.value)}
          />
        </FormField>
      </div>
    </FormDialog>
  );
}

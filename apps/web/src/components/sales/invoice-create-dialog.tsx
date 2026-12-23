import { useDeferredValue, useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { PreflightDialog } from "@/components/app-record/preflight-dialog";
import { CustomerPicker } from "@/components/customers/customer-picker";
import { useAskedSave } from "@/components/customers/customer-ui";
import { useSubmissionKey } from "@/components/inventory/count-errors";
import {
  QuantityInput,
  SearchSelect,
  stateOf,
} from "@/components/inventory/pickers";
import { isQuantity, useFormatQuantity } from "@/components/inventory/quantity";
import {
  LoadError,
  MetaLine,
  OptionSelect,
  SectionEmpty,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { trimZeros } from "@/components/purchasing/quote-ui";
import { FormField } from "@/components/purchasing/supplier-ui";
import { Skeleton } from "@/components/ui/skeleton";
import type {
  CreatedInvoice,
  OrderLinesToInvoice,
  OrderToInvoice,
} from "@/fetchers/sales/invoices";
import { useCreateInvoice } from "@/hooks/mutations/sales/use-invoice-mutations";
import {
  useOrderLinesToInvoice,
  useOrdersToInvoice,
} from "@/hooks/queries/sales/use-invoices";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import { useInvoiceError, useInvoiceProblem } from "./invoice-ui";

type Line = OrderLinesToInvoice["lines"][number];

/**
 * Starts a draft invoice: for an order, with what left so far already filled
 * in, or for a customer alone, whose lines are added on the invoice. Give
 * `orderId` to invoice one order from its own page.
 */
export function InvoiceCreateDialog({
  workspaceId,
  orderId: fixedOrderId,
  customerId: startCustomerId,
  /** Off in a workspace that only uses Service: it has no orders. */
  withOrders = true,
  open,
  onOpenChange,
  onCreated,
}: {
  workspaceId: string;
  orderId?: string;
  customerId?: string;
  withOrders?: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (invoice: CreatedInvoice) => void;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const { canReadCustomers } = useWorkspacePermission();
  const describe = useInvoiceProblem();
  const explain = useInvoiceError();
  const create = useCreateInvoice(workspaceId);
  const submission = useSubmissionKey();
  const [error, setError] = useState<string | null>(null);
  const asked = useAskedSave<CreatedInvoice>((caught) =>
    setError(explain(caught)),
  );
  const [source, setSource] = useState<"order" | "customer">("order");
  const [pickedOrder, setPickedOrder] = useState<OrderToInvoice | null>(null);
  const [customerId, setCustomerId] = useState<string | null>(null);
  // Only what was typed over; the rest is what left and isn't billed yet.
  const [typed, setTyped] = useState<Record<string, string>>({});

  // biome-ignore lint/correctness/useExhaustiveDependencies: a fresh form each time the dialog opens
  useEffect(() => {
    if (!open) return;
    submission.settle();
    setError(null);
    setSource(withOrders ? "order" : "customer");
    setPickedOrder(null);
    setCustomerId(startCustomerId ?? null);
    setTyped({});
  }, [open]);

  const orderId = fixedOrderId ?? pickedOrder?.id ?? null;
  const forOrder = Boolean(fixedOrderId) || source === "order";
  const lines = useOrderLinesToInvoice(
    workspaceId,
    open && forOrder ? orderId : null,
  );
  const waiting = (lines.data?.lines ?? []).filter(
    (line) => Number(line.remainingQuantity) > 0,
  );
  const quantityOf = (line: Line) =>
    typed[line.orderLineId] ??
    (Number(line.suggestedQuantity) > 0
      ? trimZeros(line.suggestedQuantity)
      : "");
  const chosen = waiting
    .map((line) => ({
      orderLineId: line.orderLineId,
      quantity: quantityOf(line),
    }))
    .filter(({ quantity }) => quantity !== "" && Number(quantity) !== 0);
  const ready = forOrder
    ? Boolean(
        lines.data?.canInvoice &&
          chosen.length > 0 &&
          chosen.every(({ quantity }) => isQuantity(quantity)),
      )
    : customerId !== null;

  const submit = () => {
    setError(null);
    const what = forOrder
      ? { orderId: orderId ?? "", orderLines: chosen }
      : { customerId: customerId ?? "" };
    void asked.save(async (acknowledgedWarnings) => {
      const invoice = await create.mutateAsync({
        ...what,
        acknowledgedWarnings,
        idempotencyKey: submission.keyFor(JSON.stringify(what)),
      });
      submission.settle();
      toast.success(
        t("sales:invoices.toast.created", { number: invoice.number }),
      );
      onOpenChange(false);
      onCreated(invoice);
      return invoice;
    });
  };

  return (
    <>
      <FormDialog
        className="sm:max-w-xl"
        open={open}
        onOpenChange={onOpenChange}
        title={t("sales:invoices.create.title")}
        description={
          forOrder
            ? t("sales:invoices.create.orderDescription")
            : t("sales:invoices.create.customerDescription")
        }
        submitLabel={t("sales:invoices.create.submit")}
        submitDisabled={!ready}
        pending={create.isPending}
        error={error}
        onSubmit={submit}
      >
        {!fixedOrderId && withOrders && canReadCustomers() && (
          <FormField
            id={`${baseId}-source`}
            label={t("sales:invoices.create.source")}
          >
            <OptionSelect
              id={`${baseId}-source`}
              value={source}
              onChange={(next) => {
                setError(null);
                setSource(next === "customer" ? "customer" : "order");
              }}
              options={[
                { value: "order", label: t("sales:invoices.create.fromOrder") },
                {
                  value: "customer",
                  label: t("sales:invoices.create.fromCustomer"),
                },
              ]}
            />
          </FormField>
        )}
        {forOrder && !fixedOrderId && (
          <FormField
            id={`${baseId}-order`}
            label={t("sales:invoices.fields.order")}
          >
            <OrderToInvoicePicker
              id={`${baseId}-order`}
              workspaceId={workspaceId}
              customerId={startCustomerId}
              value={pickedOrder}
              onChange={(order) => {
                setPickedOrder(order);
                setTyped({});
                setError(null);
              }}
            />
          </FormField>
        )}
        {!forOrder && (
          <FormField
            id={`${baseId}-customer`}
            label={t("sales:invoices.fields.customer")}
          >
            <CustomerPicker
              id={`${baseId}-customer`}
              workspaceId={workspaceId}
              value={customerId}
              allowCreate
              onChange={setCustomerId}
            />
          </FormField>
        )}
        {forOrder &&
          orderId &&
          (lines.isError ? (
            <LoadError onRetry={() => void lines.refetch()} />
          ) : !lines.data ? (
            <div className="space-y-2" aria-busy="true">
              <Skeleton className="h-14 w-full" />
              <Skeleton className="h-14 w-full" />
            </div>
          ) : waiting.length === 0 ? (
            <SectionEmpty>{t("sales:invoices.create.allBilled")}</SectionEmpty>
          ) : !lines.data.canInvoice ? (
            <SectionEmpty>{t("sales:invoices.create.notNow")}</SectionEmpty>
          ) : (
            <fieldset className="min-w-0 space-y-2">
              <legend className="font-medium text-sm">
                {t("sales:invoices.create.quantities")}
              </legend>
              <SectionList>
                {waiting.map((line) => (
                  <BillLine
                    key={line.orderLineId}
                    line={line}
                    value={quantityOf(line)}
                    onChange={(value) =>
                      setTyped((current) => ({
                        ...current,
                        [line.orderLineId]: value,
                      }))
                    }
                  />
                ))}
              </SectionList>
              {chosen.length === 0 && (
                <p className="text-muted-foreground text-xs">
                  {t("sales:invoices.create.nothingLeftYet")}
                </p>
              )}
            </fieldset>
          ))}
      </FormDialog>
      <PreflightDialog {...asked.dialogProps} describe={describe} />
    </>
  );
}

function BillLine({
  line,
  value,
  onChange,
}: {
  line: Line;
  value: string;
  onChange: (value: string) => void;
}) {
  const { t } = useTranslation();
  const quantity = useFormatQuantity();
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-3 py-2.5">
      <div className="min-w-0 flex-1 basis-48 space-y-0.5">
        <p className="break-words font-medium text-sm">{line.description}</p>
        <MetaLine
          parts={[
            line.itemNumber,
            line.kind === "charge"
              ? null
              : t("sales:invoices.create.shipped", {
                  shipped: quantity(line.shippedQuantity, null),
                  ordered: quantity(line.quantity, line.unitCode),
                }),
            Number(line.invoicedQuantity) > 0
              ? t("sales:invoices.create.billed", {
                  quantity: quantity(line.invoicedQuantity, line.unitCode),
                })
              : null,
          ]}
        />
      </div>
      <QuantityInput
        className="w-full sm:w-36"
        label={t("sales:invoices.create.quantityOf", {
          name: line.description,
        })}
        value={value}
        unitCode={line.unitCode ?? ""}
        invalid={value !== "" && !isQuantity(value, true)}
        onChange={onChange}
      />
    </li>
  );
}

/** A confirmed order with something left to invoice. */
function OrderToInvoicePicker({
  workspaceId,
  customerId,
  value,
  onChange,
  id,
}: {
  workspaceId: string;
  customerId?: string;
  value: OrderToInvoice | null;
  onChange: (order: OrderToInvoice | null) => void;
  id: string;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const q = useDeferredValue(search.trim());
  const list = useOrdersToInvoice(
    workspaceId,
    { ...(q ? { q } : {}), ...(customerId ? { customerId } : {}) },
    open,
  );
  return (
    <SearchSelect<OrderToInvoice>
      id={id}
      value={value?.id ?? null}
      chosen={value}
      options={list.data?.orders ?? []}
      state={stateOf(list)}
      onOpenChange={setOpen}
      search={search}
      onSearchChange={setSearch}
      onSelect={onChange}
      text={(order) => `${order.number} · ${order.customerName}`}
      placeholder={t("sales:invoices.create.chooseOrder")}
      searchLabel={t("sales:invoices.create.searchOrder")}
      emptyText={
        q
          ? t("sales:invoices.create.noOrderMatches")
          : t("sales:invoices.create.noOrder")
      }
      row={(order) => (
        <span className="flex min-w-0 items-center gap-2">
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate">{order.customerName}</span>
            <span className="truncate text-[11px] text-muted-foreground">
              <span className="font-mono">{order.number}</span>
              {order.customerPo && ` · ${order.customerPo}`}
            </span>
          </span>
          {order.ready && (
            <span className="shrink-0 text-muted-foreground text-xs">
              {t("sales:invoices.create.ready")}
            </span>
          )}
        </span>
      )}
    />
  );
}

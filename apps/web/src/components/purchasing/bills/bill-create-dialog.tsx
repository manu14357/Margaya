import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  LoadError,
  SectionEmpty,
} from "@/components/maintenance/maintenance-common";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import type { Bill, BillableOrder } from "@/fetchers/finance/bills";
import { useCreateBill } from "@/hooks/mutations/finance/use-bill-mutations";
import { useBillableOrders } from "@/hooks/queries/finance/use-bills";
import { FormDialog } from "../quote-forms";
import { trimZeros } from "../quote-ui";
import { SupplierPicker } from "../supplier-picker";
import { FormField, orNull } from "../supplier-ui";
import { useBillError } from "./bill-ui";

/** Lines of an order that still have something received and not billed. */
export function openLines(order: BillableOrder) {
  return order.lines.filter((line) => Number(line.toBill) > 0);
}

/**
 * A new bill: the supplier, its own invoice number and dates, and the
 * orders it bills. The lines fill from what those orders received and no
 * bill counts yet; the page edits them after.
 */
export function BillCreateDialog({
  workspaceId,
  supplierId: initialSupplier,
  orderIds: initialOrders,
  open,
  onOpenChange,
  onCreated,
}: {
  workspaceId: string;
  supplierId?: string;
  /** Orders ticked from the start, such as the order it was opened from. */
  orderIds?: readonly string[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (bill: Bill) => void;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const id = (field: string) => `${baseId}-${field}`;
  const explain = useBillError();
  const create = useCreateBill(workspaceId);
  const [supplierId, setSupplierId] = useState<string | null>(null);
  const [reference, setReference] = useState("");
  const [billDate, setBillDate] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [orderIds, setOrderIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const orders = useBillableOrders(workspaceId, open ? supplierId : null);

  const initialKey = initialOrders?.join(",") ?? "";
  useEffect(() => {
    if (!open) return;
    setSupplierId(initialSupplier ?? null);
    setReference("");
    setBillDate("");
    setDueDate("");
    setOrderIds(initialKey ? initialKey.split(",") : []);
    setError(null);
  }, [open, initialSupplier, initialKey]);

  const list = orders.data?.orders ?? [];
  const chosen = list.filter((order) => orderIds.includes(order.id));
  const currencies = new Set(chosen.map((order) => order.currency));
  const mixed = currencies.size > 1;

  const toggle = (orderId: string, on: boolean) =>
    setOrderIds((ids) =>
      on ? [...ids, orderId] : ids.filter((other) => other !== orderId),
    );

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("purchasing:bills.create.title")}
      description={t("purchasing:bills.create.description")}
      submitLabel={t("purchasing:bills.create.submit")}
      submitDisabled={!supplierId || mixed}
      pending={create.isPending}
      error={error ?? (mixed ? t("purchasing:bills.create.mixed") : null)}
      onSubmit={() => {
        if (!supplierId) return;
        setError(null);
        create.mutate(
          {
            supplierId,
            supplierReference: orNull(reference),
            billDate: billDate || null,
            dueDate: dueDate || null,
            orderIds,
          },
          {
            onSuccess: (bill) => {
              onOpenChange(false);
              onCreated(bill);
            },
            onError: (caught) => setError(explain(caught)),
          },
        );
      }}
    >
      <FormField
        id={id("supplier")}
        label={t("purchasing:bills.fields.supplier")}
      >
        <SupplierPicker
          id={id("supplier")}
          workspaceId={workspaceId}
          value={supplierId}
          onChange={(next) => {
            setSupplierId(next);
            setOrderIds([]);
          }}
        />
      </FormField>
      <FormField
        id={id("reference")}
        label={t("purchasing:bills.fields.supplierReference")}
        hint={t("purchasing:bills.fields.supplierReferenceHint")}
      >
        <Input
          id={id("reference")}
          maxLength={120}
          value={reference}
          onChange={(event) => setReference(event.target.value)}
        />
      </FormField>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          id={id("date")}
          label={t("purchasing:bills.fields.billDate")}
          hint={t("purchasing:bills.create.dateHint")}
        >
          <Input
            id={id("date")}
            type="date"
            value={billDate}
            onChange={(event) => setBillDate(event.target.value)}
          />
        </FormField>
        <FormField id={id("due")} label={t("purchasing:bills.fields.dueDate")}>
          <Input
            id={id("due")}
            type="date"
            min={billDate || undefined}
            value={dueDate}
            onChange={(event) => setDueDate(event.target.value)}
          />
        </FormField>
      </div>
      {supplierId && (
        <fieldset className="min-w-0 space-y-2">
          <legend className="font-medium text-sm">
            {t("purchasing:bills.create.orders")}
          </legend>
          <p className="text-muted-foreground text-xs">
            {t("purchasing:bills.create.ordersHint")}
          </p>
          {orders.isPending ? (
            <Skeleton className="h-16 w-full" />
          ) : orders.isError ? (
            <LoadError onRetry={() => void orders.refetch()} />
          ) : list.length === 0 ? (
            <SectionEmpty>{t("purchasing:bills.create.noOrders")}</SectionEmpty>
          ) : (
            <ul className="flex max-h-64 flex-col divide-y divide-border/60 overflow-y-auto rounded-md border border-border">
              {list.map((order) => {
                const open = openLines(order);
                return (
                  <li key={order.id}>
                    <label
                      htmlFor={id(`order-${order.id}`)}
                      className="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-accent/40"
                    >
                      <Checkbox
                        id={id(`order-${order.id}`)}
                        checked={orderIds.includes(order.id)}
                        onCheckedChange={(checked) =>
                          toggle(order.id, checked === true)
                        }
                      />
                      <span className="min-w-0 flex-1">
                        <span className="font-mono">{order.number}</span>
                        <span className="block text-muted-foreground text-xs">
                          {open.length > 0
                            ? t("purchasing:bills.create.linesToBill", {
                                count: open.length,
                                quantity: open
                                  .map(
                                    (line) =>
                                      `${trimZeros(line.toBill)} × ${line.description}`,
                                  )
                                  .slice(0, 2)
                                  .join(", "),
                              })
                            : t("purchasing:bills.create.nothingReceived")}
                        </span>
                      </span>
                      <span className="text-muted-foreground text-xs">
                        {order.currency}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
        </fieldset>
      )}
    </FormDialog>
  );
}

import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  BinPicker,
  QuantityInput,
  SitePicker,
} from "@/components/inventory/pickers";
import { isQuantity } from "@/components/inventory/quantity";
import { OptionSelect } from "@/components/maintenance/maintenance-common";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormField } from "@/components/purchasing/supplier-ui";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type {
  WorkOrder,
  WorkOrderPriority,
} from "@/fetchers/production/work-orders";
import { useWorkOrderMutations } from "@/hooks/mutations/production/use-work-order-mutations";
import { useSites } from "@/hooks/queries/site/use-sites";
import { toast } from "@/lib/toast";
import {
  orNull,
  PRIORITIES,
  plain,
  useOrderError,
  usePriorityLabels,
} from "./order-ui";

const draftOf = (order: WorkOrder) => ({
  quantity: plain(order.quantity),
  scrapAllowance: plain(order.scrapAllowance),
  startDate: order.startDate ?? "",
  dueDate: order.dueDate ?? "",
  priority: order.priority,
  siteId: order.site?.id ?? null,
  outputBinId: order.outputBin?.id ?? null,
  customerName: order.customerName ?? "",
  reference: order.reference ?? "",
  notes: order.notes ?? "",
});

/** The order's own facts. Its operations and material change in place. */
export function OrderEditDialog({
  workspaceId,
  order,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  order: WorkOrder;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const explain = useOrderError();
  const priorities = usePriorityLabels();
  const sites = useSites(workspaceId);
  const { update } = useWorkOrderMutations({ workspaceId, orderId: order.id });
  const [form, setForm] = useState(() => draftOf(order));
  const [error, setError] = useState<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: only on opening
  useEffect(() => {
    if (!open) return;
    setForm(draftOf(order));
    setError(null);
  }, [open]);

  const set = <Key extends keyof typeof form>(
    key: Key,
    value: (typeof form)[Key],
  ) => setForm((current) => ({ ...current, [key]: value }));
  const live = (sites.data ?? []).filter((site) => !site.archivedAt);

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("production:orders.edit.title", { number: order.number })}
      submitLabel={t("production:orders.edit.submit")}
      submitDisabled={
        !isQuantity(form.quantity) ||
        (!!form.scrapAllowance && !isQuantity(form.scrapAllowance, true))
      }
      pending={update.isPending}
      error={error}
      onSubmit={() => {
        setError(null);
        update.mutate(
          {
            quantity: form.quantity,
            scrapAllowance: form.scrapAllowance || "0",
            startDate: form.startDate || null,
            dueDate: form.dueDate || null,
            priority: form.priority,
            siteId: form.siteId,
            outputBinId: form.outputBinId,
            customerName: orNull(form.customerName),
            reference: orNull(form.reference),
            notes: orNull(form.notes),
          },
          {
            onSuccess: () => {
              toast.success(t("production:orders.toast.saved"));
              onOpenChange(false);
            },
            onError: (caught) => setError(explain(caught)),
          },
        );
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          id={`${id}-quantity`}
          label={t("production:orders.fields.quantity")}
        >
          <QuantityInput
            id={`${id}-quantity`}
            value={form.quantity}
            onChange={(value) => set("quantity", value)}
            unitCode={order.item.unit}
            decimals={order.item.decimals}
          />
        </FormField>
        <FormField
          id={`${id}-allowance`}
          label={t("production:orders.fields.allowance")}
        >
          <QuantityInput
            id={`${id}-allowance`}
            value={form.scrapAllowance}
            onChange={(value) => set("scrapAllowance", value)}
            unitCode={order.item.unit}
            decimals={order.item.decimals}
          />
        </FormField>
        <FormField
          id={`${id}-start`}
          label={t("production:orders.fields.startDate")}
        >
          <Input
            id={`${id}-start`}
            type="date"
            max={form.dueDate || undefined}
            value={form.startDate}
            onChange={(event) => set("startDate", event.target.value)}
          />
        </FormField>
        <FormField
          id={`${id}-due`}
          label={t("production:orders.fields.dueDate")}
        >
          <Input
            id={`${id}-due`}
            type="date"
            min={form.startDate || undefined}
            value={form.dueDate}
            onChange={(event) => set("dueDate", event.target.value)}
          />
        </FormField>
        <FormField
          id={`${id}-priority`}
          label={t("production:orders.fields.priority")}
        >
          <OptionSelect
            id={`${id}-priority`}
            value={form.priority}
            onChange={(value) =>
              set("priority", (value ?? "normal") as WorkOrderPriority)
            }
            options={PRIORITIES.map((value) => ({
              value,
              label: priorities[value],
            }))}
          />
        </FormField>
        {live.length > 0 && (
          <FormField
            id={`${id}-site`}
            label={t("production:orders.fields.site")}
          >
            <SitePicker
              id={`${id}-site`}
              workspaceId={workspaceId}
              value={form.siteId}
              noneLabel={t("production:orders.edit.noSite")}
              onChange={(siteId) =>
                setForm((current) => ({
                  ...current,
                  siteId,
                  outputBinId:
                    siteId === current.siteId ? current.outputBinId : null,
                }))
              }
            />
          </FormField>
        )}
        {order.inventoryOn && form.siteId && (
          <FormField id={`${id}-bin`} label={t("production:orders.fields.bin")}>
            <BinPicker
              id={`${id}-bin`}
              workspaceId={workspaceId}
              siteId={form.siteId}
              itemId={order.item.id}
              unitCode={order.item.unit}
              value={form.outputBinId}
              noneLabel={t("production:orders.edit.usualBin")}
              onChange={(binId) => set("outputBinId", binId)}
            />
          </FormField>
        )}
        <FormField
          id={`${id}-customer`}
          label={t("production:orders.fields.customer")}
        >
          <Input
            id={`${id}-customer`}
            maxLength={200}
            value={form.customerName}
            onChange={(event) => set("customerName", event.target.value)}
          />
        </FormField>
        <FormField
          id={`${id}-reference`}
          label={t("production:orders.fields.reference")}
        >
          <Input
            id={`${id}-reference`}
            maxLength={200}
            value={form.reference}
            onChange={(event) => set("reference", event.target.value)}
          />
        </FormField>
      </div>
      <FormField id={`${id}-notes`} label={t("production:orders.fields.notes")}>
        <Textarea
          id={`${id}-notes`}
          maxLength={10000}
          value={form.notes}
          onChange={(event) => set("notes", event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

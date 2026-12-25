import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useEditConflict } from "@/components/app-record/edit-conflict";
import {
  AddressSelect,
  ContactSelect,
} from "@/components/customers/customer-parts";
import { CustomerPicker } from "@/components/customers/customer-picker";
import { SitePicker } from "@/components/inventory/pickers";
import { OptionSelect } from "@/components/maintenance/maintenance-common";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { trimZeros } from "@/components/purchasing/quote-ui";
import {
  type Incoterm,
  IncotermSelect,
} from "@/components/purchasing/shipping-terms";
import { FormField, orNull } from "@/components/purchasing/supplier-ui";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type {
  SalesOrder,
  UpdateSalesOrderInput,
} from "@/fetchers/sales/orders";
import { getSalesOrder } from "@/fetchers/sales/orders";
import type { SalesOrderMutations } from "@/hooks/mutations/sales/use-sales-order-mutations";
import { useGetActiveWorkspaceUsers } from "@/hooks/queries/workspace-users/use-get-active-workspace-users";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import { typedDecimal } from "@/lib/typed-decimal";
import { can, useSalesOrderError } from "./order-ui";

const draftOf = (order: SalesOrder) => ({
  customerId: order.customer.id,
  contactId: order.contact?.id ?? null,
  shipToId: order.shipTo?.id ?? null,
  billToId: order.billTo?.id ?? null,
  customerPo: order.customerPo ?? "",
  ownerId: order.owner?.id ?? null,
  currency: order.currency,
  taxPercent: trimZeros(order.taxPercent),
  orderDate: order.orderDate ?? "",
  promisedDate: order.promisedDate ?? "",
  siteId: order.site?.id ?? null,
  terms: order.terms ?? "",
  shippingMethod: order.shippingMethod ?? "",
  incoterm: order.incoterm as Incoterm | null,
  carrier: order.carrier ?? "",
  customerNotes: order.customerNotes ?? "",
  internalNotes: order.internalNotes ?? "",
});
type Draft = ReturnType<typeof draftOf>;

/** Only what was changed, as the API takes it; "" clears a field. */
export function salesOrderPatch(
  before: Draft,
  now: Draft,
): UpdateSalesOrderInput {
  const patch: Record<string, string | null> = {};
  for (const key of Object.keys(now) as (keyof Draft)[]) {
    const value = now[key];
    if (value === before[key]) continue;
    if (key === "taxPercent") patch[key] = typedDecimal(value ?? "") || "0";
    else if (key === "currency")
      patch[key] = (value ?? "").trim().toUpperCase();
    else patch[key] = orNull(value ?? "");
  }
  return patch as UpdateSalesOrderInput;
}

/**
 * What the order says as a whole. What was agreed with the customer shows
 * only while the order is a draft; the lines have their own dialog.
 */
export function SalesOrderEditDialog({
  workspaceId,
  order,
  update,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  order: SalesOrder;
  update: SalesOrderMutations["update"];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const id = (field: string) => `${baseId}-${field}`;
  const explain = useSalesOrderError();
  const { canReadCustomers } = useWorkspacePermission();
  const { data: members } = useGetActiveWorkspaceUsers(workspaceId);
  const [before, setBefore] = useState<Draft>(() => draftOf(order));
  const [draft, setDraft] = useState<Draft>(before);
  const [error, setError] = useState<string | null>(null);
  const others = useEditConflict();

  // biome-ignore lint/correctness/useExhaustiveDependencies: refilled when the dialog opens, not when the order refetches under it
  useEffect(() => {
    if (!open) return;
    const fresh = draftOf(order);
    setBefore(fresh);
    setDraft(fresh);
    setError(null);
  }, [open]);

  const agreed = can(order, "edit");
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));
  const owners = (members?.members ?? []).map((member) => ({
    value: member.userId,
    label: member.user?.name ?? member.userId,
  }));
  const { owner } = order;
  // Keeps an owner who left the workspace.
  if (owner && !owners.some((entry) => entry.value === owner.id)) {
    owners.push({ value: owner.id, label: owner.name });
  }

  const submit = async () => {
    const patch = salesOrderPatch(before, draft);
    if (patch.currency !== undefined && !/^[A-Z]{3}$/.test(patch.currency)) {
      setError(t("sales:orders.edit.currencyInvalid"));
      return;
    }
    if (Object.keys(patch).length === 0) {
      onOpenChange(false);
      return;
    }
    setError(null);
    const met = await others.check(before, draft, async () => {
      const now = await getSalesOrder({ workspaceId, orderId: order.id });
      return { form: draftOf(now), updatedAt: now.updatedAt };
    });
    if (met) {
      setBefore(met.latest);
      setDraft(met.draft);
      setError(met.message);
      return;
    }
    update.mutate(
      { ...patch, readAt: others.readAt() },
      {
        onSuccess: () => {
          toast.success(t("sales:orders.toast.saved"));
          onOpenChange(false);
        },
        onError: (caught) => {
          if (others.late(caught, () => void submit())) return;
          setError(explain(caught));
        },
      },
    );
  };

  const date = (field: "orderDate" | "promisedDate", label: string) => (
    <FormField id={id(field)} label={label}>
      <Input
        id={id(field)}
        type="date"
        value={draft[field]}
        onChange={(event) => set(field, event.target.value)}
      />
    </FormField>
  );
  const area = (
    field: "terms" | "customerNotes" | "internalNotes",
    label: string,
    hint?: string,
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
    <FormDialog
      className="sm:max-w-xl"
      open={open}
      onOpenChange={onOpenChange}
      title={t("sales:orders.edit.title", { number: order.number })}
      description={agreed ? undefined : t("sales:orders.edit.confirmedNote")}
      submitLabel={t("sales:orders.edit.save")}
      pending={others.checking || update.isPending}
      error={error}
      onSubmit={() => void submit()}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {agreed && !order.quote && canReadCustomers() && (
          <FormField
            id={id("customer")}
            label={t("sales:orders.fields.customer")}
            className="sm:col-span-2"
          >
            <CustomerPicker
              id={id("customer")}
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
        {canReadCustomers() && (
          <>
            <FormField
              id={id("contact")}
              label={t("sales:orders.fields.contact")}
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
              id={id("ship-to")}
              label={t("sales:orders.fields.shipTo")}
            >
              <AddressSelect
                id={id("ship-to")}
                kind="ship_to"
                workspaceId={workspaceId}
                customerId={draft.customerId}
                value={draft.shipToId}
                onChange={(value) => set("shipToId", value)}
              />
            </FormField>
            <FormField
              id={id("bill-to")}
              label={t("sales:orders.fields.billTo")}
            >
              <AddressSelect
                id={id("bill-to")}
                kind="bill_to"
                workspaceId={workspaceId}
                customerId={draft.customerId}
                value={draft.billToId}
                onChange={(value) => set("billToId", value)}
              />
            </FormField>
          </>
        )}
        <FormField id={id("po")} label={t("sales:orders.fields.customerPo")}>
          <Input
            id={id("po")}
            value={draft.customerPo}
            maxLength={200}
            autoComplete="off"
            onChange={(event) => set("customerPo", event.target.value)}
          />
        </FormField>
        {agreed && date("orderDate", t("sales:orders.fields.orderDate"))}
        {date("promisedDate", t("sales:orders.fields.promisedDate"))}
        <FormField id={id("site")} label={t("sales:orders.fields.site")}>
          <SitePicker
            id={id("site")}
            workspaceId={workspaceId}
            value={draft.siteId}
            onChange={(value) => set("siteId", value)}
            noneLabel={t("sales:orders.edit.noSite")}
          />
        </FormField>
        <FormField id={id("owner")} label={t("sales:orders.fields.owner")}>
          <OptionSelect
            id={id("owner")}
            value={draft.ownerId}
            onChange={(value) => set("ownerId", value)}
            noneLabel={t("sales:orders.edit.noOwner")}
            options={owners}
          />
        </FormField>
        <FormField
          id={id("shipping-method")}
          label={t("purchasing:shipping.method")}
        >
          <Input
            id={id("shipping-method")}
            value={draft.shippingMethod}
            maxLength={200}
            autoComplete="off"
            placeholder={t("purchasing:shipping.methodExample")}
            onChange={(event) => set("shippingMethod", event.target.value)}
          />
        </FormField>
        <FormField
          id={id("incoterm")}
          label={t("purchasing:shipping.incoterm")}
        >
          <IncotermSelect
            id={id("incoterm")}
            value={draft.incoterm}
            onChange={(value) => set("incoterm", value)}
          />
        </FormField>
        <FormField id={id("carrier")} label={t("purchasing:shipping.carrier")}>
          <Input
            id={id("carrier")}
            value={draft.carrier}
            maxLength={200}
            autoComplete="off"
            onChange={(event) => set("carrier", event.target.value)}
          />
        </FormField>
        {agreed && (
          <div className="grid grid-cols-2 gap-4">
            <FormField
              id={id("tax")}
              label={t("sales:orders.fields.taxPercent")}
            >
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
              label={t("sales:orders.fields.currency")}
            >
              <Input
                id={id("currency")}
                value={draft.currency}
                maxLength={3}
                autoComplete="off"
                className="uppercase"
                onChange={(event) => set("currency", event.target.value)}
              />
            </FormField>
          </div>
        )}
      </div>
      {agreed && area("terms", t("sales:orders.fields.terms"))}
      {area(
        "customerNotes",
        t("sales:orders.fields.customerNotes"),
        t("sales:orders.edit.customerNotesHint"),
      )}
      {area(
        "internalNotes",
        t("sales:orders.fields.internalNotes"),
        t("sales:orders.edit.internalNotesHint"),
      )}
    </FormDialog>
  );
}

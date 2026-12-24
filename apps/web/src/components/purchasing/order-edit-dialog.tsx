import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useEditConflict } from "@/components/app-record/edit-conflict";
import { SitePicker } from "@/components/inventory/pickers";
import { OptionSelect } from "@/components/maintenance/maintenance-common";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { Order, UpdateOrderInput } from "@/fetchers/purchasing/orders";
import { getOrder } from "@/fetchers/purchasing/orders";
import type { OrderMutations } from "@/hooks/mutations/purchasing/use-order-mutations";
import useGetProjects from "@/hooks/queries/project/use-get-projects";
import { useSupplier } from "@/hooks/queries/purchasing/use-suppliers";
import { useGetActiveWorkspaceUsers } from "@/hooks/queries/workspace-users/use-get-active-workspace-users";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import { typedDecimal } from "@/lib/typed-decimal";
import { can, useOrderError } from "./order-ui";
import { PriceInput } from "./price";
import { FormDialog } from "./quote-forms";
import { trimZeros } from "./quote-ui";
import { type Incoterm, IncotermSelect } from "./shipping-terms";
import { SupplierPicker } from "./supplier-picker";
import { FormField } from "./supplier-ui";

const draftOf = (order: Order) => ({
  supplierId: order.supplier.id as string | null,
  contactId: order.contact?.id ?? null,
  locationId: order.location?.id ?? null,
  currency: order.currency,
  orderDate: order.orderDate ?? "",
  requiredDate: order.requiredDate ?? "",
  promisedDate: order.promisedDate ?? "",
  supplierReference: order.supplierReference ?? "",
  shipToSiteId: order.shipToSite?.id ?? null,
  shipToText: order.shipToText ?? "",
  paymentTerms: order.paymentTerms ?? "",
  shippingMethod: order.shippingMethod ?? "",
  incoterm: order.incoterm as Incoterm | null,
  carrier: order.carrier ?? "",
  shippingCost: trimZeros(order.shippingCost),
  taxAmount: trimZeros(order.taxAmount),
  projectId: order.project?.id ?? null,
  buyerId: order.buyer?.id ?? null,
  supplierNotes: order.supplierNotes ?? "",
  internalNotes: order.internalNotes ?? "",
});
type Draft = ReturnType<typeof draftOf>;

/** Only what was changed, as the API takes it; "" clears a field. */
export function orderPatch(before: Draft, now: Draft): UpdateOrderInput {
  const patch: Record<string, string | null> = {};
  for (const key of Object.keys(now) as (keyof Draft)[]) {
    const value = now[key];
    if (value === before[key]) continue;
    if (key === "shippingCost" || key === "taxAmount") {
      patch[key] = typedDecimal(value ?? "") || "0";
    } else if (key === "currency") {
      patch[key] = (value ?? "").trim().toUpperCase();
    } else if (key === "supplierId") {
      if (value) patch[key] = value;
    } else {
      patch[key] = value?.trim() || null;
    }
  }
  // Another supplier has its own contacts and addresses.
  if (patch.supplierId) {
    delete patch.contactId;
    delete patch.locationId;
  }
  return patch as UpdateOrderInput;
}

/**
 * The order's details. What the supplier agreed to shows only while it can
 * change: in a draft, or in a released order that is being changed.
 */
export function OrderEditDialog({
  workspaceId,
  order,
  update,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  order: Order;
  update: OrderMutations["update"];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const id = (field: string) => `${baseId}-${field}`;
  const explain = useOrderError();
  const { canReadSuppliers } = useWorkspacePermission();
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
  // The supplier and the currency are fixed by the first release.
  const fresh = agreed && order.revision === 0;
  const promised = agreed || can(order, "set_promised");
  const { data: projects } = useGetProjects({ workspaceId });
  const { data: members } = useGetActiveWorkspaceUsers(workspaceId);
  const supplier = useSupplier(
    workspaceId,
    open && agreed && canReadSuppliers() ? draft.supplierId : null,
  );
  const ownContacts = draft.supplierId === before.supplierId;

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));

  const submit = async () => {
    const patch = orderPatch(before, draft);
    if (Object.keys(patch).length === 0) {
      onOpenChange(false);
      return;
    }
    setError(null);
    const met = await others.check(before, draft, async () => {
      const now = await getOrder({ workspaceId, orderId: order.id });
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
          toast.success(t("purchasing:orders.toast.saved"));
          onOpenChange(false);
        },
        onError: (caught) => {
          if (others.late(caught, () => void submit())) return;
          setError(explain(caught));
        },
      },
    );
  };

  const date = (
    field: "orderDate" | "requiredDate" | "promisedDate",
    label: string,
    hint?: string,
  ) => (
    <FormField id={id(field)} label={label} hint={hint}>
      <Input
        id={id(field)}
        type="date"
        value={draft[field]}
        onChange={(event) => set(field, event.target.value)}
      />
    </FormField>
  );
  const area = (
    field: "shipToText" | "supplierNotes" | "internalNotes",
    label: string,
    hint: string,
  ) => (
    <FormField id={id(field)} label={label} hint={hint}>
      <Textarea
        id={id(field)}
        rows={2}
        maxLength={field === "shipToText" ? 2_000 : 5_000}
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
      title={t("purchasing:orders.form.title", { number: order.number })}
      description={
        agreed ? undefined : t("purchasing:orders.form.releasedNote")
      }
      submitLabel={t("purchasing:orders.form.save")}
      pending={others.checking || update.isPending}
      error={error}
      onSubmit={() => void submit()}
    >
      {fresh && (
        <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_8rem]">
          <FormField
            id={id("supplier")}
            label={t("purchasing:orders.fields.supplier")}
          >
            <SupplierPicker
              id={id("supplier")}
              workspaceId={workspaceId}
              value={draft.supplierId}
              onChange={(supplierId) =>
                supplierId && set("supplierId", supplierId)
              }
            />
          </FormField>
          <FormField
            id={id("currency")}
            label={t("purchasing:orders.fields.currency")}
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
        </div>
      )}
      {agreed && ownContacts && supplier.data && (
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            id={id("contact")}
            label={t("purchasing:orders.fields.contact")}
          >
            <OptionSelect
              id={id("contact")}
              value={draft.contactId}
              onChange={(value) => set("contactId", value)}
              noneLabel={t("purchasing:orders.form.noContact")}
              options={supplier.data.contacts.map((contact) => ({
                value: contact.id,
                label: contact.name,
              }))}
            />
          </FormField>
          <FormField
            id={id("location")}
            label={t("purchasing:orders.fields.location")}
          >
            <OptionSelect
              id={id("location")}
              value={draft.locationId}
              onChange={(value) => set("locationId", value)}
              noneLabel={t("purchasing:orders.form.noLocation")}
              options={supplier.data.locations.map((location) => ({
                value: location.id,
                label: location.name,
              }))}
            />
          </FormField>
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        {agreed &&
          date(
            "orderDate",
            t("purchasing:orders.fields.orderDate"),
            t("purchasing:orders.form.orderDateHint"),
          )}
        {agreed &&
          date("requiredDate", t("purchasing:orders.fields.requiredDate"))}
        {promised &&
          date("promisedDate", t("purchasing:orders.fields.promisedDate"))}
        <FormField
          id={id("reference")}
          label={t("purchasing:orders.fields.supplierReference")}
        >
          <Input
            id={id("reference")}
            value={draft.supplierReference}
            maxLength={200}
            autoComplete="off"
            onChange={(event) => set("supplierReference", event.target.value)}
          />
        </FormField>
        {agreed && (
          <>
            <FormField
              id={id("site")}
              label={t("purchasing:orders.fields.shipTo")}
            >
              <SitePicker
                id={id("site")}
                workspaceId={workspaceId}
                value={draft.shipToSiteId}
                onChange={(value) => set("shipToSiteId", value)}
                noneLabel={t("purchasing:orders.form.noSite")}
              />
            </FormField>
            <FormField
              id={id("terms")}
              label={t("purchasing:orders.fields.paymentTerms")}
            >
              <Input
                id={id("terms")}
                value={draft.paymentTerms}
                maxLength={200}
                autoComplete="off"
                onChange={(event) => set("paymentTerms", event.target.value)}
              />
            </FormField>
            <FormField
              id={id("method")}
              label={t("purchasing:shipping.method")}
            >
              <Input
                id={id("method")}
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
            <FormField
              id={id("carrier")}
              label={t("purchasing:shipping.carrier")}
            >
              <Input
                id={id("carrier")}
                value={draft.carrier}
                maxLength={200}
                autoComplete="off"
                onChange={(event) => set("carrier", event.target.value)}
              />
            </FormField>
            <FormField
              id={id("shipping")}
              label={t("purchasing:orders.totals.shipping")}
            >
              <PriceInput
                id={id("shipping")}
                value={draft.shippingCost}
                currency={draft.currency}
                onChange={(value) => set("shippingCost", value)}
              />
            </FormField>
            <FormField
              id={id("tax")}
              label={t("purchasing:orders.totals.tax")}
              hint={
                order?.taxFromCodes
                  ? t("sales:taxCodes.fromCodesHint")
                  : t("purchasing:orders.form.taxHint")
              }
            >
              <PriceInput
                id={id("tax")}
                disabled={order?.taxFromCodes}
                value={draft.taxAmount}
                currency={draft.currency}
                onChange={(value) => set("taxAmount", value)}
              />
            </FormField>
          </>
        )}
        <FormField
          id={id("buyer")}
          label={t("purchasing:orders.fields.buyer")}
          hint={t("purchasing:orders.form.buyerHint")}
        >
          <OptionSelect
            id={id("buyer")}
            value={draft.buyerId}
            onChange={(value) => set("buyerId", value)}
            noneLabel={t("purchasing:orders.form.noBuyer")}
            options={withCurrent(
              (members?.members ?? []).map((member) => ({
                value: member.userId,
                label: member.user?.name ?? member.userId,
              })),
              order.buyer,
            )}
          />
        </FormField>
        <FormField
          id={id("project")}
          label={t("purchasing:orders.fields.project")}
        >
          <OptionSelect
            id={id("project")}
            value={draft.projectId}
            onChange={(value) => set("projectId", value)}
            noneLabel={t("purchasing:orders.form.noProject")}
            options={withCurrent(
              (projects ?? []).map((project) => ({
                value: project.id,
                label: project.name,
              })),
              order.project,
            )}
          />
        </FormField>
      </div>
      {agreed &&
        area(
          "shipToText",
          t("purchasing:orders.fields.shipToText"),
          t("purchasing:orders.form.shipToTextHint"),
        )}
      {agreed &&
        area(
          "supplierNotes",
          t("purchasing:orders.fields.supplierNotes"),
          t("purchasing:orders.form.supplierNotesHint"),
        )}
      {area(
        "internalNotes",
        t("purchasing:orders.fields.internalNotes"),
        t("purchasing:orders.form.internalNotesHint"),
      )}
    </FormDialog>
  );
}

/** Keeps a chosen value the list leaves out (archived, left the workspace). */
function withCurrent(
  options: { value: string; label: string }[],
  current: { id: string; name: string } | null,
) {
  return !current || options.some((option) => option.value === current.id)
    ? options
    : [...options, { value: current.id, label: current.name }];
}

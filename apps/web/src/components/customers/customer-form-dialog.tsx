import { ChevronRight } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { PreflightDialog } from "@/components/app-record/preflight-dialog";
import { OptionSelect } from "@/components/maintenance/maintenance-common";
import ProjectMemberPicker from "@/components/project/project-member-picker";
import {
  type Incoterm,
  IncotermSelect,
} from "@/components/purchasing/shipping-terms";
import {
  FormError,
  FormField,
  orNull,
  readDays,
} from "@/components/purchasing/supplier-ui";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type {
  CreateCustomerInput,
  CustomerDetail,
} from "@/fetchers/customers/customers";
import {
  useCreateCustomer,
  useUpdateCustomer,
} from "@/hooks/mutations/customers/use-customer-mutations";
import { useCompanyProfile } from "@/hooks/queries/company-profile/use-company-profile";
import { usePriceLists } from "@/hooks/queries/customers/use-price-lists";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import { typedDecimal } from "@/lib/typed-decimal";
import {
  CustomerTypeInput,
  useAskedSave,
  useCustomerError,
  useDescribeCustomerProblem,
} from "./customer-ui";

const TEXT_FIELDS = [
  "name",
  "type",
  "currency",
  "email",
  "phone",
  "website",
  "paymentTerms",
  "shippingMethod",
  "carrier",
  "taxId",
  "taxPercent",
  "externalRef",
  "notes",
] as const;
type TextField = (typeof TEXT_FIELDS)[number];
type Draft = Record<TextField, string> & {
  contact: string;
  paymentDays: string;
  incoterm: Incoterm | null;
  ownerId: string | null;
  priceListId: string | null;
};

function draftOf(customer: CustomerDetail | undefined): Draft {
  const text = Object.fromEntries(
    TEXT_FIELDS.map((field) => [field, customer?.[field] ?? ""]),
  ) as Record<TextField, string>;
  return {
    ...text,
    // No tax is the usual case: an empty field, not a zero to clear.
    taxPercent: Number(text.taxPercent) ? text.taxPercent : "",
    contact: "",
    paymentDays: customer?.paymentDays?.toString() ?? "",
    incoterm: customer?.incoterm ?? null,
    ownerId: customer?.owner?.id ?? null,
    priceListId: customer?.priceList?.id ?? null,
  };
}

/**
 * Creates a customer, or changes one. A new one needs a name; terms, tax and
 * prices wait under "More details". A look-alike is shown before anything is
 * saved.
 */
export function CustomerFormDialog({
  workspaceId,
  customer,
  initialName,
  open,
  onOpenChange,
  onSaved,
}: {
  workspaceId: string;
  /** The customer to change; a new one without it. */
  customer?: CustomerDetail;
  initialName?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved?: (customer: CustomerDetail) => void;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const id = (field: string) => `${baseId}-${field}`;
  const { canReadSalesPrices, canUpdateSalesPrices } = useWorkspacePermission();
  const seesPrices = canReadSalesPrices();
  // Choosing the customer's own list sets its prices: sales_price:update.
  const choosesList = seesPrices && canUpdateSalesPrices();
  const profile = useCompanyProfile(workspaceId, open && !customer);
  const priceLists = usePriceLists(workspaceId, open);
  const create = useCreateCustomer(workspaceId);
  const update = useUpdateCustomer(workspaceId, customer?.id ?? "");
  const describe = useDescribeCustomerProblem();
  const explain = useCustomerError();
  const [draft, setDraft] = useState<Draft>(() => draftOf(customer));
  const [error, setError] = useState<string | null>(null);
  const asked = useAskedSave<CustomerDetail>((caught) =>
    setError(explain(caught)),
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: refilled when the dialog opens, not when the record refetches under it
  useEffect(() => {
    if (!open) return;
    setDraft({
      ...draftOf(customer),
      name: customer?.name ?? initialName ?? "",
    });
    setError(null);
  }, [open]);

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));
  const currency =
    draft.currency.trim().toUpperCase() || profile.data?.currency || "";
  // A customer's own list: a special one, in the customer's currency.
  const ownLists = (priceLists.data?.priceLists ?? []).filter(
    (list) =>
      list.id === draft.priceListId ||
      (!list.isDefault && list.active && list.currency === currency),
  );

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    // A dialog inside a form's React tree would submit that form too.
    event.stopPropagation();
    setError(null);
    const paymentDays = readDays(draft.paymentDays);
    if (paymentDays === undefined) {
      setError(t("customers:form.paymentDaysInvalid"));
      return;
    }
    const email = orNull(draft.email);
    const phone = orNull(draft.phone);
    const contact = draft.contact.trim();
    const input: CreateCustomerInput = {
      name: draft.name.trim(),
      type: orNull(draft.type),
      ownerId: draft.ownerId,
      ...(draft.currency.trim() ? { currency } : {}),
      email,
      phone,
      website: orNull(draft.website),
      paymentTerms: orNull(draft.paymentTerms),
      paymentDays,
      shippingMethod: orNull(draft.shippingMethod),
      incoterm: draft.incoterm,
      carrier: orNull(draft.carrier),
      taxId: orNull(draft.taxId),
      taxPercent: draft.taxPercent.trim() || "0",
      externalRef: orNull(draft.externalRef),
      notes: orNull(draft.notes),
      ...(choosesList ? { priceListId: draft.priceListId } : {}),
    };
    await asked.save(async (acknowledgedWarnings) => {
      const body = { ...input, acknowledgedWarnings };
      const saved = customer
        ? await update.mutateAsync(body)
        : await create.mutateAsync({
            ...body,
            ...(contact ? { contact: { name: contact, email, phone } } : {}),
          });
      toast.success(
        customer
          ? t("customers:form.saved")
          : t("customers:form.created", { number: saved.number }),
      );
      onOpenChange(false);
      onSaved?.(saved);
      return saved;
    });
  };

  const text = (
    field: TextField,
    label: string,
    props: React.ComponentProps<typeof Input> = {},
    hint?: string,
  ) => (
    <FormField id={id(field)} label={label} hint={hint}>
      <Input
        id={id(field)}
        value={draft[field]}
        maxLength={200}
        autoComplete="off"
        onChange={(event) => set(field, event.target.value)}
        {...props}
      />
    </FormField>
  );

  const details = (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        {text("currency", t("customers:fields.currency"), {
          maxLength: 3,
          placeholder: profile.data?.currency,
          className: "uppercase placeholder:normal-case",
        })}
        {seesPrices && (
          <FormField
            id={id("price-list")}
            label={t("customers:fields.priceList")}
          >
            <OptionSelect
              id={id("price-list")}
              value={draft.priceListId}
              disabled={!choosesList}
              noneLabel={t("customers:form.standardPrices")}
              options={ownLists.map((list) => ({
                value: list.id,
                label: list.name,
              }))}
              onChange={(priceListId) => set("priceListId", priceListId)}
            />
          </FormField>
        )}
        {text("paymentTerms", t("customers:fields.paymentTerms"), {
          placeholder: t("customers:form.paymentTermsExample"),
        })}
        <FormField
          id={id("payment-days")}
          label={t("customers:fields.paymentDays")}
          hint={t("customers:form.paymentDaysHint")}
        >
          <Input
            id={id("payment-days")}
            inputMode="numeric"
            value={draft.paymentDays}
            maxLength={3}
            onChange={(event) => set("paymentDays", event.target.value)}
          />
        </FormField>
        {text("shippingMethod", t("purchasing:shipping.method"), {
          placeholder: t("purchasing:shipping.methodExample"),
        })}
        <FormField
          id={id("incoterm")}
          label={t("purchasing:shipping.incoterm")}
        >
          <IncotermSelect
            id={id("incoterm")}
            value={draft.incoterm}
            onChange={(incoterm) => set("incoterm", incoterm)}
          />
        </FormField>
        {text("carrier", t("purchasing:shipping.carrier"))}
        {text("taxPercent", t("customers:fields.taxPercent"), {
          inputMode: "decimal",
          maxLength: 10,
          placeholder: "0",
          onBlur: (event) =>
            set("taxPercent", typedDecimal(event.target.value)),
        })}
        {text("taxId", t("customers:fields.taxId"), { maxLength: 100 })}
        {text("website", t("customers:fields.website"), {
          inputMode: "url",
          maxLength: 500,
        })}
        {text("externalRef", t("customers:fields.externalRef"))}
        <FormField id={id("owner")} label={t("customers:fields.owner")}>
          <ProjectMemberPicker
            id={id("owner")}
            workspaceId={workspaceId}
            value={draft.ownerId}
            onChange={(ownerId) => set("ownerId", ownerId)}
            label={t("customers:fields.owner")}
            noneLabel={t("customers:form.noOwner")}
          />
        </FormField>
      </div>
      <FormField
        id={id("notes")}
        label={t("customers:fields.notes")}
        hint={t("customers:form.notesHint")}
      >
        <Textarea
          id={id("notes")}
          value={draft.notes}
          rows={3}
          maxLength={5_000}
          onChange={(event) => set("notes", event.target.value)}
        />
      </FormField>
    </div>
  );

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-xl">
          <form onSubmit={submit} className="contents">
            <DialogHeader>
              <DialogTitle>
                {customer
                  ? t("customers:form.editTitle")
                  : t("customers:form.newTitle")}
              </DialogTitle>
              <DialogDescription>
                {customer
                  ? t("customers:form.editDescription")
                  : t("customers:form.newDescription")}
              </DialogDescription>
            </DialogHeader>
            <DialogPanel className="space-y-4">
              {text("name", t("customers:fields.name"), {
                required: true,
                autoFocus: !customer,
              })}
              <div className="grid gap-4 sm:grid-cols-2">
                {!customer && (
                  <FormField
                    id={id("contact")}
                    label={t("customers:fields.contact")}
                  >
                    <Input
                      id={id("contact")}
                      value={draft.contact}
                      maxLength={200}
                      autoComplete="off"
                      onChange={(event) => set("contact", event.target.value)}
                    />
                  </FormField>
                )}
                <FormField id={id("type")} label={t("customers:fields.type")}>
                  <CustomerTypeInput
                    id={id("type")}
                    workspaceId={workspaceId}
                    value={draft.type}
                    onChange={(type) => set("type", type)}
                    placeholder={t("customers:form.typeExample")}
                  />
                </FormField>
                {text("email", t("customers:fields.email"), { type: "email" })}
                {text("phone", t("customers:fields.phone"), {
                  type: "tel",
                  maxLength: 60,
                })}
              </div>
              {customer ? (
                details
              ) : (
                <Collapsible>
                  <CollapsibleTrigger className="flex min-h-11 items-center gap-1.5 rounded-md text-muted-foreground text-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring sm:min-h-8 [&[data-panel-open]>svg]:rotate-90">
                    <ChevronRight
                      aria-hidden
                      className="size-4 transition-transform"
                    />
                    {t("customers:form.more")}
                  </CollapsibleTrigger>
                  <CollapsibleContent className="-mx-1 px-1 pt-3 pb-1">
                    {details}
                  </CollapsibleContent>
                </Collapsible>
              )}
              <FormError>{error}</FormError>
            </DialogPanel>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
              >
                {t("common:actions.cancel")}
              </Button>
              <Button
                type="submit"
                loading={create.isPending || update.isPending}
                disabled={!draft.name.trim()}
              >
                {customer
                  ? t("customers:form.save")
                  : t("customers:form.create")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <PreflightDialog {...asked.dialogProps} describe={describe} />
    </>
  );
}

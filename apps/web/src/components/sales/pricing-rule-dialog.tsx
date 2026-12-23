import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { CustomerPicker } from "@/components/customers/customer-picker";
import { CustomerTypeInput } from "@/components/customers/customer-ui";
import {
  errorText,
  OptionSelect,
} from "@/components/maintenance/maintenance-common";
import { PriceInput } from "@/components/purchasing/price";
import { PurchaseItemPicker } from "@/components/purchasing/purchase-item-picker";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormField } from "@/components/purchasing/supplier-ui";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { PricingRule } from "@/fetchers/finance/pricing";
import { usePricingRuleMutations } from "@/hooks/mutations/finance/use-pricing-mutations";
import { useCompanyProfile } from "@/hooks/queries/company-profile/use-company-profile";
import { useItemCategories } from "@/hooks/queries/item/use-items";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import {
  type RuleDraft,
  type RuleFor,
  type RuleOn,
  readPriority,
  ruleDraft,
  ruleInput,
  ruleReady,
} from "./pricing-rule-draft";

/**
 * A new pricing rule, or one to change. Mount it anew for each rule, so a
 * refetched list never overwrites what was typed.
 */
export function PricingRuleDialog({
  workspaceId,
  rule,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  /** Null: a new rule. */
  rule: PricingRule | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const id = (field: string) => `${baseId}-${field}`;
  const { canReadCustomers, canReadItems } = useWorkspacePermission();
  const [draft, setDraft] = useState<RuleDraft>(() => ruleDraft(rule));
  const [error, setError] = useState<string | null>(null);
  const { create, update } = usePricingRuleMutations(workspaceId);
  const profile = useCompanyProfile(workspaceId, open);
  const groups = useItemCategories(
    workspaceId,
    false,
    open && draft.on === "group",
  );
  const set = <K extends keyof RuleDraft>(key: K, value: RuleDraft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));

  const currency = (
    draft.currency ||
    profile.data?.currency ||
    ""
  ).toUpperCase();
  const groupOptions = (groups.data?.categories ?? []).map((group) => ({
    value: group.id,
    label: group.name,
  }));
  // An archived group the rule already names stays choosable.
  if (
    rule?.itemCategory &&
    !groupOptions.some((option) => option.value === rule.itemCategory?.id)
  ) {
    groupOptions.unshift({
      value: rule.itemCategory.id,
      label: rule.itemCategory.name,
    });
  }

  const submit = () => {
    setError(null);
    const input = ruleInput(draft, currency);
    const options = {
      onSuccess: () => {
        toast.success(t("sales:pricingRules.saved"));
        onOpenChange(false);
      },
      onError: (caught: unknown) =>
        setError(errorText(caught, t("sales:pricingRules.saveError"))),
    };
    if (rule) update.mutate({ pricingRuleId: rule.id, input }, options);
    else create.mutate(input, options);
  };

  return (
    <FormDialog
      className="sm:max-w-xl"
      open={open}
      onOpenChange={onOpenChange}
      title={
        rule
          ? t("sales:pricingRules.form.editTitle")
          : t("sales:pricingRules.form.newTitle")
      }
      description={t("sales:pricingRules.form.hint")}
      submitLabel={
        rule
          ? t("sales:pricingRules.form.save")
          : t("sales:pricingRules.form.create")
      }
      submitDisabled={!ruleReady(draft, currency)}
      pending={create.isPending || update.isPending}
      error={error}
      onSubmit={submit}
    >
      <FormField id={id("name")} label={t("sales:pricingRules.form.name")}>
        <Input
          id={id("name")}
          required
          autoFocus
          maxLength={120}
          autoComplete="off"
          placeholder={t("sales:pricingRules.form.nameExample")}
          value={draft.name}
          onChange={(event) => set("name", event.target.value)}
        />
      </FormField>

      <div className="grid gap-4 sm:grid-cols-2">
        <FormField id={id("for")} label={t("sales:pricingRules.form.for")}>
          <OptionSelect
            id={id("for")}
            value={draft.for}
            options={[
              {
                value: "everyone",
                label: t("sales:pricingRules.form.everyone"),
              },
              ...(canReadCustomers() || draft.for === "customer"
                ? [
                    {
                      value: "customer",
                      label: t("sales:pricingRules.form.oneCustomer"),
                    },
                  ]
                : []),
              { value: "type", label: t("sales:pricingRules.form.ofType") },
            ]}
            onChange={(value) => value && set("for", value as RuleFor)}
          />
        </FormField>
        {draft.for === "customer" && (
          <FormField
            id={id("customer")}
            label={t("sales:pricingRules.form.customer")}
          >
            <CustomerPicker
              id={id("customer")}
              className="w-full"
              workspaceId={workspaceId}
              value={draft.customerId}
              onChange={(customerId) => set("customerId", customerId)}
            />
          </FormField>
        )}
        {draft.for === "type" && (
          <FormField
            id={id("type")}
            label={t("sales:pricingRules.form.customerType")}
          >
            <CustomerTypeInput
              id={id("type")}
              workspaceId={workspaceId}
              value={draft.customerType}
              placeholder={t("customers:form.typeExample")}
              onChange={(value) => set("customerType", value)}
            />
          </FormField>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <FormField id={id("on")} label={t("sales:pricingRules.form.on")}>
          <OptionSelect
            id={id("on")}
            value={draft.on}
            options={[
              { value: "all", label: t("sales:pricingRules.form.allItems") },
              ...(canReadItems() || draft.on !== "all"
                ? [
                    {
                      value: "item",
                      label: t("sales:pricingRules.form.oneItem"),
                    },
                    {
                      value: "group",
                      label: t("sales:pricingRules.form.itemGroup"),
                    },
                  ]
                : []),
            ]}
            onChange={(value) => value && set("on", value as RuleOn)}
          />
        </FormField>
        {draft.on === "item" && (
          <FormField id={id("item")} label={t("sales:pricingRules.form.item")}>
            <PurchaseItemPicker
              id={id("item")}
              className="w-full"
              workspaceId={workspaceId}
              value={draft.item}
              onChange={(item) => set("item", item)}
            />
          </FormField>
        )}
        {draft.on === "group" && (
          <FormField
            id={id("group")}
            label={t("sales:pricingRules.form.group")}
            hint={
              groups.isSuccess && groupOptions.length === 0
                ? t("sales:pricingRules.form.noGroups")
                : undefined
            }
          >
            <OptionSelect
              id={id("group")}
              value={draft.itemCategoryId}
              noneLabel={t("sales:pricingRules.form.chooseGroup")}
              options={groupOptions}
              onChange={(value) => set("itemCategoryId", value)}
            />
          </FormField>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <FormField id={id("kind")} label={t("sales:pricingRules.form.gives")}>
          <OptionSelect
            id={id("kind")}
            value={draft.kind}
            options={[
              {
                value: "discount",
                label: t("sales:pricingRules.form.discount"),
              },
              { value: "price", label: t("sales:pricingRules.form.price") },
            ]}
            onChange={(value) =>
              value && set("kind", value as RuleDraft["kind"])
            }
          />
        </FormField>
        {draft.kind === "price" ? (
          <div className="grid grid-cols-[minmax(0,1fr)_5rem] gap-2">
            <FormField
              id={id("price")}
              label={t("sales:pricingRules.form.unitPrice")}
            >
              <PriceInput
                id={id("price")}
                value={draft.unitPrice}
                currency={currency}
                onChange={(value) => set("unitPrice", value)}
              />
            </FormField>
            <FormField
              id={id("currency")}
              label={t("sales:pricingRules.form.currency")}
            >
              <Input
                id={id("currency")}
                className="uppercase"
                maxLength={3}
                autoComplete="off"
                placeholder={profile.data?.currency}
                value={draft.currency}
                onChange={(event) => set("currency", event.target.value.trim())}
              />
            </FormField>
          </div>
        ) : (
          <FormField
            id={id("percent")}
            label={t("sales:pricingRules.form.percent")}
            hint={t("sales:pricingRules.form.percentHint")}
          >
            <PriceInput
              id={id("percent")}
              value={draft.discountPercent}
              currency="%"
              onChange={(value) => set("discountPercent", value)}
            />
          </FormField>
        )}
        <FormField
          id={id("quantity")}
          label={t("sales:pricingRules.form.minQuantity")}
          hint={t("sales:pricingRules.form.minQuantityHint")}
        >
          <Input
            id={id("quantity")}
            inputMode="decimal"
            autoComplete="off"
            maxLength={20}
            value={draft.minQuantity}
            onChange={(event) => set("minQuantity", event.target.value)}
          />
        </FormField>
        <FormField
          id={id("priority")}
          label={t("sales:pricingRules.form.priority")}
          hint={t("sales:pricingRules.form.priorityHint")}
        >
          <Input
            id={id("priority")}
            inputMode="numeric"
            autoComplete="off"
            maxLength={5}
            value={draft.priority}
            aria-invalid={readPriority(draft.priority) === null || undefined}
            onChange={(event) => set("priority", event.target.value)}
          />
        </FormField>
        <FormField
          id={id("from")}
          label={t("sales:pricingRules.form.validFrom")}
        >
          <Input
            id={id("from")}
            type="date"
            max={draft.validTo || undefined}
            value={draft.validFrom}
            onChange={(event) => set("validFrom", event.target.value)}
          />
        </FormField>
        <FormField id={id("to")} label={t("sales:pricingRules.form.validTo")}>
          <Input
            id={id("to")}
            type="date"
            min={draft.validFrom || undefined}
            value={draft.validTo}
            onChange={(event) => set("validTo", event.target.value)}
          />
        </FormField>
      </div>

      <div className="flex items-center gap-2">
        <Checkbox
          id={id("active")}
          checked={draft.active}
          onCheckedChange={(checked) => set("active", checked === true)}
        />
        <Label htmlFor={id("active")} className="font-normal">
          {t("sales:pricingRules.form.active")}
        </Label>
      </div>
    </FormDialog>
  );
}

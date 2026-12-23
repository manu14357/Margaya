import { Plus, ShieldCheck } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { RowActions } from "@/components/customers/customer-contacts";
import { CustomerPicker } from "@/components/customers/customer-picker";
import {
  CustomerTypeInput,
  useCustomerError,
} from "@/components/customers/customer-ui";
import {
  ConfirmDelete,
  LoadError,
  OptionSelect,
  RowsSkeleton,
  SectionEmpty,
} from "@/components/maintenance/maintenance-common";
import {
  itemCode,
  type PurchaseItem,
  PurchaseItemPicker,
} from "@/components/purchasing/purchase-item-picker";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormField, orNull } from "@/components/purchasing/supplier-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import type { SalesRule, SalesRuleInput } from "@/fetchers/sales/setup";
import { useSalesRuleMutations } from "@/hooks/mutations/sales/use-sales-setup-mutations";
import { useItemCategories } from "@/hooks/queries/item/use-items";
import { useSalesRules } from "@/hooks/queries/sales/use-sales-setup";
import { toast } from "@/lib/toast";
import { typedDecimal } from "@/lib/typed-decimal";

type Condition = SalesRule["condition"];
export const RULE_CONDITIONS: readonly Condition[] = [
  "not_sold",
  "min_quantity",
  "max_quantity",
  "quantity_multiple",
  "min_unit_price",
  "max_discount_percent",
];
const MAX_RULES = 200;

export function useConditionLabels(): Record<Condition, string> {
  const { t } = useTranslation();
  return {
    not_sold: t("sales:rules.conditions.notSold"),
    min_quantity: t("sales:rules.conditions.minQuantity"),
    max_quantity: t("sales:rules.conditions.maxQuantity"),
    quantity_multiple: t("sales:rules.conditions.quantityMultiple"),
    min_unit_price: t("sales:rules.conditions.minUnitPrice"),
    max_discount_percent: t("sales:rules.conditions.maxDiscount"),
  };
}

/** "Lowest quantity: 10", what it covers and for whom, in one line. */
export function useRuleSummary() {
  const { t } = useTranslation();
  const conditions = useConditionLabels();
  return (rule: SalesRule) => {
    const limit =
      rule.condition === "not_sold"
        ? conditions.not_sold
        : rule.value === null
          ? `${conditions[rule.condition]}: ${t("sales:prices.hidden")}`
          : rule.condition === "max_discount_percent"
            ? `${conditions[rule.condition]}: ${rule.value}%`
            : `${conditions[rule.condition]}: ${rule.value}`;
    const what = rule.item
      ? itemCode(rule.item)
      : rule.category
        ? t("sales:rules.inCategory", { category: rule.category.name })
        : t("sales:rules.everyItem");
    const who = rule.customer
      ? rule.customer.name
      : rule.customerType
        ? t("sales:rules.ofType", { type: rule.customerType })
        : t("sales:rules.everyone");
    return t("sales:rules.summary", { limit, what, who });
  };
}

/**
 * The checks every quote and order line goes through. A warning asks
 * before saving; a stop can't be passed.
 */
export function SalesRulesEditor({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const explain = useCustomerError();
  const rules = useSalesRules(workspaceId);
  const { update, remove } = useSalesRuleMutations(workspaceId);
  const summary = useRuleSummary();
  const [editing, setEditing] = useState<SalesRule | "new" | null>(null);
  const [removing, setRemoving] = useState<SalesRule | null>(null);
  const failed = (caught: unknown) =>
    toast.error(explain(caught, t("sales:settings.saveError")));

  if (rules.isPending) return <RowsSkeleton rows={2} />;
  if (rules.isError) return <LoadError onRetry={() => void rules.refetch()} />;
  const rows = rules.data.rules;

  return (
    <div className="w-full space-y-2">
      {rows.length === 0 ? (
        <SectionEmpty>{t("sales:rules.empty")}</SectionEmpty>
      ) : (
        <ul className="divide-y divide-border/60 rounded-md border border-border">
          {rows.map((rule) => (
            <li
              key={rule.id}
              className="flex min-h-12 items-center gap-2 px-3 py-2 pointer-coarse:min-h-14"
            >
              <div className="min-w-0 flex-1">
                <p
                  className={`flex flex-wrap items-center gap-1.5 break-words text-sm ${
                    rule.active ? "" : "text-muted-foreground"
                  }`}
                >
                  {rule.name}
                  <Badge
                    variant={rule.severity === "block" ? "error" : "warning"}
                  >
                    {rule.severity === "block"
                      ? t("sales:rules.block")
                      : t("sales:rules.warn")}
                  </Badge>
                </p>
                <p className="break-words text-muted-foreground text-xs">
                  {summary(rule)}
                </p>
              </div>
              <Switch
                checked={rule.active}
                disabled={update.isPending}
                aria-label={t("sales:rules.activeOf", { name: rule.name })}
                onCheckedChange={(active) =>
                  update.mutate(
                    { id: rule.id, input: { active } },
                    { onError: failed },
                  )
                }
              />
              <RowActions
                name={rule.name}
                onEdit={() => setEditing(rule)}
                onRemove={() => setRemoving(rule)}
              />
            </li>
          ))}
        </ul>
      )}
      {rows.length < MAX_RULES && (
        <Button variant="outline" onClick={() => setEditing("new")}>
          <Plus aria-hidden />
          {t("sales:rules.add")}
        </Button>
      )}
      <RuleDialog
        workspaceId={workspaceId}
        rule={editing === "new" ? null : editing}
        open={editing !== null}
        onClose={() => setEditing(null)}
      />
      <ConfirmDelete
        name={removing?.name ?? ""}
        description={t("sales:rules.removeHint")}
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        pending={remove.isPending}
        onConfirm={() =>
          removing &&
          remove.mutate(removing.id, {
            onSuccess: () => setRemoving(null),
            onError: failed,
          })
        }
      />
    </div>
  );
}

type Scope = "all" | "item" | "category";
type Audience = "all" | "customer" | "type";
type Draft = {
  name: string;
  condition: Condition;
  value: string;
  scope: Scope;
  item: PurchaseItem | null;
  categoryId: string | null;
  audience: Audience;
  customerId: string | null;
  customerType: string;
  severity: "warn" | "block";
  message: string;
};

function draftOf(rule: SalesRule | null): Draft {
  return {
    name: rule?.name ?? "",
    condition: rule?.condition ?? "min_quantity",
    value: rule?.value ?? "",
    scope: rule?.item ? "item" : rule?.category ? "category" : "all",
    // The picker shows the number and name; the unit isn't needed here.
    item: rule?.item
      ? { ...rule.item, unit: { id: "", code: "", name: "" } }
      : null,
    categoryId: rule?.category?.id ?? null,
    audience: rule?.customer ? "customer" : rule?.customerType ? "type" : "all",
    customerId: rule?.customer?.id ?? null,
    customerType: rule?.customerType ?? "",
    severity: rule?.severity ?? "warn",
    message: rule?.message ?? "",
  };
}

/** The value as the API takes it, or null when the condition has none. */
export function ruleValue(condition: Condition, typed: string): string | null {
  return condition === "not_sold" ? null : typedDecimal(typed.trim());
}

function RuleDialog({
  workspaceId,
  rule,
  open,
  onClose,
}: {
  workspaceId: string;
  rule: SalesRule | null;
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const id = (field: string) => `${baseId}-${field}`;
  const explain = useCustomerError();
  const conditions = useConditionLabels();
  const categories = useItemCategories(workspaceId, false, open);
  const { create, update } = useSalesRuleMutations(workspaceId);
  const [draft, setDraft] = useState<Draft>(() => draftOf(rule));
  const [error, setError] = useState<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: refilled when the dialog opens, not when the list refetches under it
  useEffect(() => {
    if (!open) return;
    setDraft(draftOf(rule));
    setError(null);
  }, [open]);

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));
  const needsValue = draft.condition !== "not_sold";
  // A lowest price someone may not see stays as it is.
  const keepsValue =
    rule !== null &&
    rule.value === null &&
    rule.condition === draft.condition &&
    draft.condition === "min_unit_price" &&
    !draft.value.trim();
  const missing =
    !draft.name.trim() ||
    (needsValue && !draft.value.trim() && !keepsValue) ||
    (draft.scope === "item" && !draft.item) ||
    (draft.scope === "category" && !draft.categoryId) ||
    (draft.audience === "customer" && !draft.customerId) ||
    (draft.audience === "type" && !draft.customerType.trim());

  const submit = () => {
    setError(null);
    const input: SalesRuleInput = {
      name: draft.name.trim(),
      condition: draft.condition,
      severity: draft.severity,
      ...(keepsValue ? {} : { value: ruleValue(draft.condition, draft.value) }),
      itemId: draft.scope === "item" ? (draft.item?.id ?? null) : null,
      categoryId: draft.scope === "category" ? draft.categoryId : null,
      customerId: draft.audience === "customer" ? draft.customerId : null,
      customerType:
        draft.audience === "type" ? orNull(draft.customerType) : null,
      message: orNull(draft.message),
    };
    const callbacks = {
      onSuccess: onClose,
      onError: (caught: unknown) => setError(explain(caught)),
    };
    if (rule) update.mutate({ id: rule.id, input }, callbacks);
    else create.mutate(input, callbacks);
  };

  const valueLabel =
    draft.condition === "max_discount_percent"
      ? t("sales:rules.form.percent")
      : draft.condition === "min_unit_price"
        ? t("sales:rules.form.price")
        : t("sales:rules.form.quantity");

  return (
    <FormDialog
      open={open}
      onOpenChange={(next) => !next && onClose()}
      title={rule ? t("sales:rules.form.editTitle") : t("sales:rules.add")}
      description={t("sales:rules.form.hint")}
      submitLabel={t("customers:form.save")}
      submitDisabled={missing}
      pending={create.isPending || update.isPending}
      error={error}
      onSubmit={submit}
    >
      <FormField id={id("name")} label={t("sales:rules.form.name")}>
        <Input
          id={id("name")}
          required
          autoFocus
          maxLength={120}
          autoComplete="off"
          placeholder={t("sales:rules.form.nameExample")}
          value={draft.name}
          onChange={(event) => set("name", event.target.value)}
        />
      </FormField>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField id={id("condition")} label={t("sales:rules.form.condition")}>
          <OptionSelect
            id={id("condition")}
            value={draft.condition}
            options={RULE_CONDITIONS.map((value) => ({
              value,
              label: conditions[value],
            }))}
            onChange={(value) =>
              value &&
              set(
                "condition",
                RULE_CONDITIONS.find((known) => known === value) ??
                  draft.condition,
              )
            }
          />
        </FormField>
        {needsValue && (
          <FormField
            id={id("value")}
            label={valueLabel}
            hint={
              draft.condition === "min_unit_price"
                ? t("sales:rules.form.priceHint")
                : undefined
            }
          >
            <Input
              id={id("value")}
              inputMode="decimal"
              maxLength={20}
              autoComplete="off"
              placeholder={keepsValue ? t("sales:prices.hidden") : undefined}
              value={draft.value}
              onChange={(event) => set("value", event.target.value)}
            />
          </FormField>
        )}
        <FormField id={id("scope")} label={t("sales:rules.form.items")}>
          <OptionSelect
            id={id("scope")}
            value={draft.scope}
            options={[
              { value: "all", label: t("sales:rules.everyItem") },
              { value: "item", label: t("sales:rules.form.oneItem") },
              { value: "category", label: t("sales:rules.form.category") },
            ]}
            onChange={(value) =>
              set(
                "scope",
                value === "item" || value === "category" ? value : "all",
              )
            }
          />
        </FormField>
        {draft.scope === "item" && (
          <FormField id={id("item")} label={t("customers:parts.item")}>
            <PurchaseItemPicker
              id={id("item")}
              workspaceId={workspaceId}
              value={draft.item}
              onChange={(item) => set("item", item)}
            />
          </FormField>
        )}
        {draft.scope === "category" && (
          <FormField id={id("category")} label={t("sales:rules.form.category")}>
            <OptionSelect
              id={id("category")}
              value={draft.categoryId}
              options={(categories.data?.categories ?? []).map((category) => ({
                value: category.id,
                label: category.name,
              }))}
              onChange={(value) => set("categoryId", value)}
            />
          </FormField>
        )}
        <FormField id={id("audience")} label={t("sales:rules.form.customers")}>
          <OptionSelect
            id={id("audience")}
            value={draft.audience}
            options={[
              { value: "all", label: t("sales:rules.everyoneOption") },
              { value: "customer", label: t("sales:rules.form.oneCustomer") },
              { value: "type", label: t("sales:rules.form.type") },
            ]}
            onChange={(value) =>
              set(
                "audience",
                value === "customer" || value === "type" ? value : "all",
              )
            }
          />
        </FormField>
        {draft.audience === "customer" && (
          <FormField id={id("customer")} label={t("sales:tabs.customers")}>
            <CustomerPicker
              id={id("customer")}
              className="w-full"
              workspaceId={workspaceId}
              value={draft.customerId}
              onChange={(customerId) => set("customerId", customerId)}
            />
          </FormField>
        )}
        {draft.audience === "type" && (
          <FormField id={id("type")} label={t("sales:rules.form.type")}>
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
      <FormField id={id("severity")} label={t("sales:rules.form.severity")}>
        <OptionSelect
          id={id("severity")}
          value={draft.severity}
          options={[
            { value: "warn", label: t("sales:rules.form.warnHint") },
            { value: "block", label: t("sales:rules.form.blockHint") },
          ]}
          onChange={(value) =>
            set("severity", value === "block" ? "block" : "warn")
          }
        />
      </FormField>
      <FormField
        id={id("message")}
        label={t("sales:rules.form.message")}
        hint={t("sales:rules.form.messageHint")}
      >
        <Input
          id={id("message")}
          maxLength={300}
          autoComplete="off"
          value={draft.message}
          onChange={(event) => set("message", event.target.value)}
        />
      </FormField>
      {!rule && (
        <p className="flex items-start gap-2 text-muted-foreground text-xs">
          <ShieldCheck aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          {t("sales:rules.form.where")}
        </p>
      )}
    </FormDialog>
  );
}

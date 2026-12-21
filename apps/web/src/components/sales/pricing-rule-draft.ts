import type { PurchaseItem } from "@/components/purchasing/purchase-item-picker";
import { trimZeros } from "@/components/purchasing/quote-ui";
import type {
  CreatePricingRuleInput,
  PricingRule,
} from "@/fetchers/finance/pricing";
import { typedDecimal } from "@/lib/typed-decimal";

// What the pricing rule form holds while someone types, and what it becomes.

export type RuleFor = "everyone" | "customer" | "type";
export type RuleOn = "all" | "item" | "group";

export type RuleDraft = {
  name: string;
  active: boolean;
  priority: string;
  for: RuleFor;
  customerId: string | null;
  customerType: string;
  on: RuleOn;
  item: PurchaseItem | null;
  itemCategoryId: string | null;
  minQuantity: string;
  validFrom: string;
  validTo: string;
  kind: "price" | "discount";
  unitPrice: string;
  /** Empty: the company's currency. */
  currency: string;
  discountPercent: string;
};

export function ruleDraft(rule: PricingRule | null): RuleDraft {
  return {
    name: rule?.name ?? "",
    active: rule?.active ?? true,
    priority: String(rule?.priority ?? 0),
    for: rule?.customer ? "customer" : rule?.customerType ? "type" : "everyone",
    customerId: rule?.customer?.id ?? null,
    customerType: rule?.customerType ?? "",
    on: rule?.item ? "item" : rule?.itemCategory ? "group" : "all",
    item: rule?.item
      ? {
          id: rule.item.id,
          number: rule.item.number,
          revision: "",
          name: rule.item.name,
          unit: { id: "", code: "" } as PurchaseItem["unit"],
        }
      : null,
    itemCategoryId: rule?.itemCategory?.id ?? null,
    minQuantity: trimZeros(rule?.minQuantity ?? null),
    validFrom: rule?.validFrom ?? "",
    validTo: rule?.validTo ?? "",
    kind: rule?.kind ?? "discount",
    unitPrice: trimZeros(rule?.unitPrice ?? null),
    currency: rule?.currency ?? "",
    discountPercent: trimZeros(rule?.discountPercent ?? null),
  };
}

/** A whole number from -1000 to 1000; null for anything else. */
export function readPriority(text: string): number | null {
  if (!/^[-+]?\d{1,4}$/.test(text.trim())) return null;
  const value = Number(text);
  return Math.abs(value) <= 1000 ? value : null;
}

const isNumber = (text: string) => /^\d+(\.\d+)?$/.test(text);

/** Whether the form says everything a rule needs. The API checks the rest. */
export function ruleReady(draft: RuleDraft, currency: string): boolean {
  const percent = typedDecimal(draft.discountPercent);
  const quantity = typedDecimal(draft.minQuantity);
  return (
    draft.name.trim() !== "" &&
    readPriority(draft.priority) !== null &&
    (draft.for !== "customer" || draft.customerId !== null) &&
    (draft.for !== "type" || draft.customerType.trim() !== "") &&
    (draft.on !== "item" || draft.item !== null) &&
    (draft.on !== "group" || draft.itemCategoryId !== null) &&
    (quantity === "" || isNumber(quantity)) &&
    (draft.kind === "price"
      ? isNumber(typedDecimal(draft.unitPrice)) && currency.length === 3
      : isNumber(percent) && Number(percent) <= 100)
  );
}

/** The whole rule: a choice that was taken back is sent as null. */
export function ruleInput(
  draft: RuleDraft,
  currency: string,
): CreatePricingRuleInput {
  const price = draft.kind === "price";
  return {
    name: draft.name.trim(),
    active: draft.active,
    priority: readPriority(draft.priority) ?? 0,
    customerId: draft.for === "customer" ? draft.customerId : null,
    customerType: draft.for === "type" ? draft.customerType.trim() : null,
    itemId: draft.on === "item" ? (draft.item?.id ?? null) : null,
    itemCategoryId: draft.on === "group" ? draft.itemCategoryId : null,
    minQuantity: typedDecimal(draft.minQuantity) || null,
    validFrom: draft.validFrom || null,
    validTo: draft.validTo || null,
    kind: draft.kind,
    unitPrice: price ? typedDecimal(draft.unitPrice) : null,
    currency: price ? currency : null,
    discountPercent: price ? null : typedDecimal(draft.discountPercent),
  };
}

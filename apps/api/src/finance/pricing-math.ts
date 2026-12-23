import {
  addDecimal,
  compareDecimal,
  divideDecimal,
  multiplyDecimal,
  roundDecimal,
} from "@margaya/apps";

// Pricing rules and markups as plain arithmetic, unit tested on their own.
//
// A rule matches a line when every condition it names holds: the customer,
// the customer's type, the item, the item's group, a minimum quantity and a
// date range (the workspace's day). The first rule that applies wins, in
// this order: higher priority, then the more specific customer (the
// customer itself before its type before anyone), then the more specific
// item (the item before its group before any), then the larger minimum
// quantity, then the name. A price rule needs the line's currency; a
// discount rule needs a price from a price list to take its percent off,
// and is passed over when there is none.

export type PricingRuleFacts = {
  id: string;
  name: string;
  active: boolean;
  priority: number;
  customerId: string | null;
  customerType: string | null;
  itemId: string | null;
  itemCategoryId: string | null;
  minQuantity: string | null;
  validFrom: string | null;
  validTo: string | null;
  kind: "price" | "discount";
  unitPrice: string | null;
  currency: string | null;
  discountPercent: string | null;
};

export type PricingLineFacts = {
  customerId: string;
  /** The customer's type as typed; compared without case or spaces. */
  customerType: string | null;
  itemId: string;
  itemCategoryId: string | null;
  quantity: string;
  currency: string;
  /** YYYY-MM-DD, the workspace's day. */
  onDate: string;
  /** What the price lists give, or null. */
  listPrice: string | null;
  /** The price list it came from. */
  listName: string | null;
};

/** How a line's price was made; the web puts it into words. */
export type PriceTrace =
  | { kind: "price"; rule: string }
  | { kind: "discount"; rule: string; percent: string; list: string | null };

export type RulePrice = {
  unitPrice: string;
  pricingRuleId: string;
  /** The rule's name when it was applied. */
  source: string;
  trace: PriceTrace;
};

const PRICE_SCALE = 6;

const typeKey = (value: string | null) => value?.trim().toLowerCase() || null;

export function ruleMatches(
  rule: PricingRuleFacts,
  line: PricingLineFacts,
): boolean {
  if (!rule.active) return false;
  if (rule.customerId && rule.customerId !== line.customerId) return false;
  const ruleType = typeKey(rule.customerType);
  if (ruleType && ruleType !== typeKey(line.customerType)) return false;
  if (rule.itemId && rule.itemId !== line.itemId) return false;
  if (rule.itemCategoryId && rule.itemCategoryId !== line.itemCategoryId) {
    return false;
  }
  if (rule.minQuantity && compareDecimal(rule.minQuantity, line.quantity) > 0) {
    return false;
  }
  if (rule.validFrom && rule.validFrom > line.onDate) return false;
  if (rule.validTo && rule.validTo < line.onDate) return false;
  if (rule.kind === "price") {
    return rule.unitPrice !== null && rule.currency === line.currency;
  }
  return rule.discountPercent !== null && line.listPrice !== null;
}

const customerRank = (rule: PricingRuleFacts) =>
  rule.customerId ? 2 : typeKey(rule.customerType) ? 1 : 0;
const itemRank = (rule: PricingRuleFacts) =>
  rule.itemId ? 2 : rule.itemCategoryId ? 1 : 0;

/** Negative when `a` goes first. */
export function compareRules(a: PricingRuleFacts, b: PricingRuleFacts) {
  return (
    b.priority - a.priority ||
    customerRank(b) - customerRank(a) ||
    itemRank(b) - itemRank(a) ||
    compareDecimal(b.minQuantity ?? "0", a.minQuantity ?? "0") ||
    a.name.localeCompare(b.name) ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

/** The percent off a price, at the price's own precision. */
export function discounted(price: string, percent: string): string {
  const keep = addDecimal("100", `-${percent}`);
  return roundDecimal(
    multiplyDecimal(multiplyDecimal(price, keep, 12), "0.01", 12),
    PRICE_SCALE,
  );
}

/** The rule that sets this line's price, and the price, or null. */
export function priceByRules(
  rules: readonly PricingRuleFacts[],
  line: PricingLineFacts,
): RulePrice | null {
  const rule = rules
    .filter((candidate) => ruleMatches(candidate, line))
    .sort(compareRules)[0];
  if (!rule) return null;
  if (rule.kind === "price") {
    return {
      unitPrice: roundDecimal(rule.unitPrice ?? "0", PRICE_SCALE),
      pricingRuleId: rule.id,
      source: rule.name,
      trace: { kind: "price", rule: rule.name },
    };
  }
  const percent = roundDecimal(rule.discountPercent ?? "0", 3);
  return {
    unitPrice: discounted(line.listPrice ?? "0", percent),
    pricingRuleId: rule.id,
    source: rule.name,
    trace: { kind: "discount", rule: rule.name, percent, list: line.listName },
  };
}

export const encodeTrace = (trace: PriceTrace) => JSON.stringify(trace);

/** A stored trace read back; null for one that isn't ours. */
export function decodeTrace(value: string | null): PriceTrace | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as Partial<PriceTrace>;
    if (parsed.kind === "price" && typeof parsed.rule === "string") {
      return { kind: "price", rule: parsed.rule };
    }
    if (
      parsed.kind === "discount" &&
      typeof parsed.rule === "string" &&
      typeof parsed.percent === "string"
    ) {
      return {
        kind: "discount",
        rule: parsed.rule,
        percent: parsed.percent,
        list: typeof parsed.list === "string" ? parsed.list : null,
      };
    }
  } catch {
    return null;
  }
  return null;
}

/** Cost plus a markup percent, at the price's precision. */
export function priceFromMarkup(unitCost: string, markupPercent: string) {
  return roundDecimal(
    multiplyDecimal(
      unitCost,
      addDecimal("1", multiplyDecimal(markupPercent, "0.01", 12), 12),
      12,
    ),
    PRICE_SCALE,
  );
}

/** priceSource of a quote price made from its cost and a markup. */
export const MARKUP_PRICE = "markup";

export const COST_PARTS = ["material", "operations", "outside"] as const;
/** A unit cost in its parts, or one markup percent per part. */
export type CostParts = Record<(typeof COST_PARTS)[number], string>;

const MAX_PERCENT = "9999.999";

/**
 * A quote price from its cost and a markup per part. The same markup on every
 * part is one markup on the whole cost, kept as before (markups null). Parts
 * marked up apart give their own price, and markupPercent becomes what the
 * price comes to over the whole cost: null at no cost, or past what a
 * percent can hold.
 */
export function quotePrice(
  unitCost: string,
  parts: CostParts,
  markups: CostParts,
): {
  unitPrice: string;
  markupPercent: string | null;
  markups: CostParts | null;
} {
  const rounded: CostParts = {
    material: roundDecimal(markups.material, 3),
    operations: roundDecimal(markups.operations, 3),
    outside: roundDecimal(markups.outside, 3),
  };
  const first = rounded.material;
  if (COST_PARTS.every((part) => compareDecimal(rounded[part], first) === 0)) {
    return {
      unitPrice: priceFromMarkup(unitCost, first),
      markupPercent: first,
      markups: null,
    };
  }
  let total = "0";
  for (const part of COST_PARTS) {
    total = addDecimal(
      total,
      multiplyDecimal(
        parts[part],
        addDecimal("1", multiplyDecimal(markups[part], "0.01", 12), 12),
        12,
      ),
      12,
    );
  }
  const unitPrice = roundDecimal(total, PRICE_SCALE);
  let overall: string | null = null;
  if (compareDecimal(unitCost, "0") > 0) {
    overall = roundDecimal(
      multiplyDecimal(
        addDecimal(divideDecimal(unitPrice, unitCost, 12), "-1", 12),
        "100",
        12,
      ),
      3,
    );
    if (compareDecimal(overall.replace("-", ""), MAX_PERCENT) > 0) {
      overall = null;
    }
  }
  return {
    unitPrice,
    markupPercent: overall,
    markups: rounded,
  };
}

/**
 * An outside operation's cost per piece for a lot: the supplier's price per
 * piece, or its minimum spread over the lot when that is more. Minor units.
 */
export function outsidePerUnit(
  unitPriceMinor: number,
  minimumMinor: number,
  lot: number,
): number {
  const pieces = lot > 0 ? lot : 1;
  return Math.max(unitPriceMinor, minimumMinor / pieces);
}

/** How many of the operation's item one root unit needs, from its key. */
export function operationFactor(
  operationKey: string,
  nodes: readonly { key: string; extendedQuantity: number }[],
): number {
  const hash = operationKey.lastIndexOf("#");
  if (hash < 0) return 1;
  const parent = operationKey.slice(0, hash);
  return nodes.find((node) => node.key === parent)?.extendedQuantity ?? 1;
}

/** Minor units of one currency as a decimal of its major unit. */
export function minorToMajor(minor: number, decimals: number): string {
  const scale = 10 ** decimals;
  return (Math.round((minor / scale) * 1e6) / 1e6).toFixed(6);
}

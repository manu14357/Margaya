import { compareDecimal, isDecimalString, roundDecimal } from "@margaya/apps";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { isKnownCurrency } from "../costing/money";
import db from "../database";
import {
  customerTable,
  itemCategoryTable,
  itemTable,
  type PricingRuleKind,
  pricingRuleTable,
} from "../database/schema";
import { publishEvent } from "../events";
import type { Executor } from "../inventory/catalog";
import {
  encodeTrace,
  type PricingRuleFacts,
  priceByRules,
} from "./pricing-math";

// Pricing rules (pricing_rule). They run inside the one place sales lines
// take their price, customer/service.ts pricesFor, so quotes, orders,
// invoices and service jobs all see the same answer. A price typed by hand
// never reaches them. Events and hints name the rule only, never a price.

export const PRICING_RULE_NOT_FOUND = "Pricing rule not found";
export const PRICING_RULE_EVENTS = {
  created: "pricing_rule.created",
  updated: "pricing_rule.updated",
  deleted: "pricing_rule.deleted",
} as const;

export type PricingRuleRow = typeof pricingRuleTable.$inferSelect;

export type ListedPrice = {
  unitPrice: string;
  source: string;
  pricingRuleId?: string | null;
  priceTrace?: string | null;
};

type PriceLine = { key: string; itemId: string; quantity: string };

/**
 * Applies the workspace's active rules to the prices the lists gave. A
 * rule's price replaces the list's; a discount takes its percent off it.
 * Lines no rule applies to keep the list price, with no rule named.
 */
export async function applyPricingRules(
  executor: Executor,
  input: {
    workspaceId: string;
    customer: { id: string; type: string | null };
    currency: string;
    onDate: string;
    lines: readonly PriceLine[];
  },
  listed: Map<string, ListedPrice | null>,
): Promise<Map<string, ListedPrice | null>> {
  if (input.lines.length === 0) return listed;
  const rules = await executor
    .select()
    .from(pricingRuleTable)
    .where(
      and(
        eq(pricingRuleTable.workspaceId, input.workspaceId),
        eq(pricingRuleTable.active, true),
      ),
    );
  if (rules.length === 0) return listed;
  const items = await executor
    .select({ id: itemTable.id, categoryId: itemTable.categoryId })
    .from(itemTable)
    .where(
      inArray(itemTable.id, [...new Set(input.lines.map((l) => l.itemId))]),
    );
  const category = new Map(items.map((item) => [item.id, item.categoryId]));
  for (const line of input.lines) {
    const list = listed.get(line.key) ?? null;
    const found = priceByRules(rules as PricingRuleFacts[], {
      customerId: input.customer.id,
      customerType: input.customer.type,
      itemId: line.itemId,
      itemCategoryId: category.get(line.itemId) ?? null,
      quantity: line.quantity,
      currency: input.currency,
      onDate: input.onDate,
      listPrice: list?.unitPrice ?? null,
      listName: list?.source ?? null,
    });
    if (!found) continue;
    listed.set(line.key, {
      unitPrice: found.unitPrice,
      source: found.source,
      pricingRuleId: found.pricingRuleId,
      priceTrace: encodeTrace(found.trace),
    });
  }
  return listed;
}

// --- Rules ----------------------------------------------------------------------

export type PricingRuleInput = {
  name?: string;
  active?: boolean;
  priority?: number;
  customerId?: string | null;
  customerType?: string | null;
  itemId?: string | null;
  itemCategoryId?: string | null;
  minQuantity?: string | null;
  validFrom?: string | null;
  validTo?: string | null;
  kind?: PricingRuleKind;
  unitPrice?: string | null;
  currency?: string | null;
  discountPercent?: string | null;
};

function bad(message: string): never {
  throw new HTTPException(400, { message });
}

const text = (value: string | null | undefined) => value?.trim() || null;

function checkedNumber(value: string, field: string, max?: string) {
  if (!isDecimalString(value) || value.startsWith("-")) {
    bad(`${field}: zero or more, as a decimal number`);
  }
  const rounded = roundDecimal(value, 6);
  // Refused, not rounded: a tiny price would be saved as 0.
  if (compareDecimal(rounded, value, 40) !== 0) {
    bad(`${field}: at most 6 decimal places`);
  }
  if (max && compareDecimal(rounded, max) > 0) bad(`${field}: at most ${max}`);
  if (compareDecimal(rounded, "1000000000000") >= 0) bad(`${field}: too large`);
  return rounded;
}

/** Ids of another workspace answer 400, never a hint they exist. */
async function checkReferences(
  executor: Executor,
  workspaceId: string,
  rule: PricingRuleInput,
) {
  if (rule.customerId) {
    const [row] = await executor
      .select({ id: customerTable.id })
      .from(customerTable)
      .where(
        and(
          eq(customerTable.id, rule.customerId),
          eq(customerTable.workspaceId, workspaceId),
        ),
      )
      .limit(1);
    if (!row) bad("customerId: customer not found");
  }
  if (rule.itemId) {
    const [row] = await executor
      .select({ id: itemTable.id })
      .from(itemTable)
      .where(
        and(
          eq(itemTable.id, rule.itemId),
          eq(itemTable.workspaceId, workspaceId),
        ),
      )
      .limit(1);
    if (!row) bad("itemId: item not found");
  }
  if (rule.itemCategoryId) {
    const [row] = await executor
      .select({ id: itemCategoryTable.id })
      .from(itemCategoryTable)
      .where(
        and(
          eq(itemCategoryTable.id, rule.itemCategoryId),
          eq(itemCategoryTable.workspaceId, workspaceId),
        ),
      )
      .limit(1);
    if (!row) bad("itemCategoryId: item group not found");
  }
}

/** The rule as stored, from what it was plus what changes. */
function normalized(merged: Required<PricingRuleInput>) {
  const name = text(merged.name);
  if (!name || name.length > 120) bad("name: 1 to 120 characters");
  if (merged.customerId && text(merged.customerType)) {
    bad("customerType: name a customer or a customer type, not both");
  }
  if (merged.itemId && merged.itemCategoryId) {
    bad("itemCategoryId: name an item or an item group, not both");
  }
  if (
    !Number.isInteger(merged.priority) ||
    merged.priority < -1000 ||
    merged.priority > 1000
  ) {
    bad("priority: a whole number from -1000 to 1000");
  }
  if (merged.validFrom && merged.validTo && merged.validFrom > merged.validTo) {
    bad("validTo: on or after validFrom");
  }
  const kind = merged.kind;
  let unitPrice: string | null = null;
  let currency: string | null = null;
  let discountPercent: string | null = null;
  if (kind === "price") {
    if (!merged.unitPrice) bad("unitPrice: a price rule needs a price");
    unitPrice = checkedNumber(merged.unitPrice, "unitPrice");
    currency = text(merged.currency)?.toUpperCase() ?? null;
    if (!currency || !isKnownCurrency(currency)) {
      bad("currency: not a currency code");
    }
  } else if (kind === "discount") {
    if (!merged.discountPercent) {
      bad("discountPercent: a discount rule needs a percent");
    }
    discountPercent = roundDecimal(
      checkedNumber(merged.discountPercent, "discountPercent", "100"),
      3,
    );
  } else {
    bad("kind: price or discount");
  }
  return {
    name,
    active: merged.active,
    priority: merged.priority,
    customerId: merged.customerId || null,
    customerType: text(merged.customerType),
    itemId: merged.itemId || null,
    itemCategoryId: merged.itemCategoryId || null,
    minQuantity: merged.minQuantity
      ? checkedNumber(merged.minQuantity, "minQuantity")
      : null,
    validFrom: merged.validFrom || null,
    validTo: merged.validTo || null,
    kind,
    unitPrice,
    currency,
    discountPercent,
  };
}

const EMPTY: Required<PricingRuleInput> = {
  name: "",
  active: true,
  priority: 0,
  customerId: null,
  customerType: null,
  itemId: null,
  itemCategoryId: null,
  minQuantity: null,
  validFrom: null,
  validTo: null,
  kind: "discount",
  unitPrice: null,
  currency: null,
  discountPercent: null,
};

const defined = (input: PricingRuleInput) =>
  Object.fromEntries(
    Object.entries(input).filter(([, value]) => value !== undefined),
  ) as PricingRuleInput;

export async function listPricingRules(workspaceId: string) {
  const rows = await db
    .select({
      rule: pricingRuleTable,
      customerName: customerTable.name,
      itemNumber: itemTable.number,
      itemName: itemTable.name,
      categoryName: itemCategoryTable.name,
    })
    .from(pricingRuleTable)
    .leftJoin(customerTable, eq(customerTable.id, pricingRuleTable.customerId))
    .leftJoin(itemTable, eq(itemTable.id, pricingRuleTable.itemId))
    .leftJoin(
      itemCategoryTable,
      eq(itemCategoryTable.id, pricingRuleTable.itemCategoryId),
    )
    .where(eq(pricingRuleTable.workspaceId, workspaceId))
    .orderBy(
      desc(pricingRuleTable.active),
      desc(pricingRuleTable.priority),
      asc(pricingRuleTable.name),
    );
  return rows.map(shapeRule);
}

function shapeRule(row: {
  rule: PricingRuleRow;
  customerName: string | null;
  itemNumber: string | null;
  itemName: string | null;
  categoryName: string | null;
}) {
  const { rule } = row;
  return {
    id: rule.id,
    name: rule.name,
    active: rule.active,
    priority: rule.priority,
    customer: rule.customerId
      ? { id: rule.customerId, name: row.customerName ?? "" }
      : null,
    customerType: rule.customerType,
    item: rule.itemId
      ? {
          id: rule.itemId,
          number: row.itemNumber ?? "",
          name: row.itemName ?? "",
        }
      : null,
    itemCategory: rule.itemCategoryId
      ? { id: rule.itemCategoryId, name: row.categoryName ?? "" }
      : null,
    minQuantity: rule.minQuantity ? roundDecimal(rule.minQuantity) : null,
    validFrom: rule.validFrom,
    validTo: rule.validTo,
    kind: rule.kind,
    unitPrice: rule.unitPrice ? roundDecimal(rule.unitPrice) : null,
    currency: rule.currency,
    discountPercent: rule.discountPercent
      ? roundDecimal(rule.discountPercent, 3)
      : null,
    updatedAt: rule.updatedAt,
  };
}

async function ruleView(workspaceId: string, id: string) {
  const all = await listPricingRules(workspaceId);
  const found = all.find((rule) => rule.id === id);
  if (!found) throw new HTTPException(404, { message: PRICING_RULE_NOT_FOUND });
  return found;
}

export async function createPricingRule(input: {
  workspaceId: string;
  userId: string;
  rule: PricingRuleInput;
}) {
  const values = normalized({ ...EMPTY, ...defined(input.rule) });
  await checkReferences(db, input.workspaceId, values);
  const [row] = await db
    .insert(pricingRuleTable)
    .values({
      ...values,
      workspaceId: input.workspaceId,
      createdBy: input.userId,
      updatedBy: input.userId,
    })
    .returning({ id: pricingRuleTable.id });
  if (!row) throw new Error("Pricing rule not saved");
  await publishEvent(PRICING_RULE_EVENTS.created, {
    workspaceId: input.workspaceId,
    pricingRuleId: row.id,
    name: values.name,
    userId: input.userId,
  });
  return ruleView(input.workspaceId, row.id);
}

async function loadRule(workspaceId: string, id: string) {
  const [row] = await db
    .select()
    .from(pricingRuleTable)
    .where(
      and(
        eq(pricingRuleTable.id, id),
        eq(pricingRuleTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  if (!row) throw new HTTPException(404, { message: PRICING_RULE_NOT_FOUND });
  return row;
}

export async function updatePricingRule(input: {
  workspaceId: string;
  userId: string;
  pricingRuleId: string;
  rule: PricingRuleInput;
}) {
  const current = await loadRule(input.workspaceId, input.pricingRuleId);
  const patch = defined(input.rule);
  // Switching the kind drops the other kind's number.
  const merged = {
    ...EMPTY,
    ...current,
    ...(patch.kind && patch.kind !== current.kind
      ? { unitPrice: null, currency: null, discountPercent: null }
      : {}),
    ...patch,
  } as Required<PricingRuleInput>;
  const values = normalized(merged);
  await checkReferences(db, input.workspaceId, values);
  await db
    .update(pricingRuleTable)
    .set({ ...values, updatedBy: input.userId, updatedAt: new Date() })
    .where(eq(pricingRuleTable.id, current.id));
  await publishEvent(PRICING_RULE_EVENTS.updated, {
    workspaceId: input.workspaceId,
    pricingRuleId: current.id,
    name: values.name,
    userId: input.userId,
    changed: Object.keys(patch),
  });
  return ruleView(input.workspaceId, current.id);
}

/**
 * Deletes a rule. Lines it priced keep their price and trace in words; they
 * only lose the link to it.
 */
export async function deletePricingRule(input: {
  workspaceId: string;
  userId: string;
  pricingRuleId: string;
}) {
  const current = await loadRule(input.workspaceId, input.pricingRuleId);
  await db.delete(pricingRuleTable).where(eq(pricingRuleTable.id, current.id));
  await publishEvent(PRICING_RULE_EVENTS.deleted, {
    workspaceId: input.workspaceId,
    pricingRuleId: current.id,
    name: current.name,
    userId: input.userId,
  });
  return { id: current.id };
}

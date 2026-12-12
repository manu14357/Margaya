import {
  addDecimal,
  compareDecimal,
  divideDecimal,
  multiplyDecimal,
  roundDecimal,
} from "@margaya/apps";
import { and, eq } from "drizzle-orm";
import { guardRuleTable, type SalesRuleCondition } from "../database/schema";
import {
  type Executor,
  loadStockItems,
  stockItemLabel,
} from "../inventory/catalog";
import type { PostingProblem } from "../utils/posting";

// Sales rules: the guard-rule engine's second kind. Every active rule whose
// item (or category) and customer (or type) fit a line is checked; a rule that
// names neither is for every line or every customer.

export type SalesRuleLine = {
  id: string;
  itemId: string | null;
  quantity: string;
  unitPrice: string;
  discountPercent: string;
};

/** The target of a problem about a line: `{ type: SALES_LINE_TARGET, id }`. */
export const SALES_LINE_TARGET = "sales_line";

/** What one is sold for, after the line's own discount. */
export function netUnitPrice(
  line: Pick<SalesRuleLine, "unitPrice" | "discountPercent">,
): string {
  return multiplyDecimal(
    line.unitPrice,
    multiplyDecimal(
      addDecimal("100", `-${line.discountPercent || "0"}`),
      "0.01",
    ),
  );
}

/** Whether the line breaks the condition. */
export function breaksSalesRule(
  condition: SalesRuleCondition,
  value: string | null,
  line: SalesRuleLine,
): boolean {
  if (condition === "not_sold") return true;
  if (value === null) return false;
  if (condition === "max_discount_percent") {
    return compareDecimal(line.discountPercent || "0", value) > 0;
  }
  // Quantities and unit prices say nothing about a one-off charge.
  if (line.itemId === null) return false;
  switch (condition) {
    case "min_quantity":
      return compareDecimal(line.quantity, value) < 0;
    case "max_quantity":
      return compareDecimal(line.quantity, value) > 0;
    case "min_unit_price":
      return compareDecimal(netUnitPrice(line), value) < 0;
    case "quantity_multiple": {
      if (compareDecimal(value, "0") <= 0) return false;
      const times = roundDecimal(divideDecimal(line.quantity, value), 0);
      return compareDecimal(multiplyDecimal(times, value), line.quantity) !== 0;
    }
  }
}

function ruleText(
  condition: SalesRuleCondition,
  item: string,
  value: string | null,
): string {
  switch (condition) {
    case "not_sold":
      return `${item} may not be sold to this customer`;
    case "min_quantity":
      return `${item}: the smallest quantity is ${value}`;
    case "max_quantity":
      return `${item}: the largest quantity is ${value}`;
    case "quantity_multiple":
      return `${item} is sold in multiples of ${value}`;
    // The limit is a sales price, and problems end up in the history.
    case "min_unit_price":
      return `${item}: the price is below the lowest one allowed`;
    case "max_discount_percent":
      return `${item}: the discount is above ${value}%`;
  }
}

/**
 * What the workspace's sales rules (guard_rule, kind "sales") say about lines
 * to sell. Run on saving and sending a quote and on confirming an order.
 */
export async function salesRuleProblems(
  executor: Executor,
  input: {
    workspaceId: string;
    customerId: string;
    customerType: string | null;
    lines: readonly SalesRuleLine[];
  },
): Promise<PostingProblem[]> {
  if (input.lines.length === 0) return [];
  const type = input.customerType?.trim().toLowerCase() || null;
  const rules = (
    await executor
      .select()
      .from(guardRuleTable)
      .where(
        and(
          eq(guardRuleTable.workspaceId, input.workspaceId),
          eq(guardRuleTable.kind, "sales"),
          eq(guardRuleTable.active, true),
        ),
      )
      .orderBy(guardRuleTable.createdAt, guardRuleTable.id)
  ).filter(
    (rule) =>
      (rule.customerId === null || rule.customerId === input.customerId) &&
      (rule.customerType === null ||
        rule.customerType.trim().toLowerCase() === type),
  );
  if (rules.length === 0) return [];
  const items = await loadStockItems(
    executor,
    input.workspaceId,
    input.lines.flatMap((line) => line.itemId ?? []),
  );
  const problems: PostingProblem[] = [];
  for (const line of input.lines) {
    const item = line.itemId ? items.get(line.itemId) : undefined;
    for (const rule of rules) {
      const { condition } = rule;
      if (!condition) continue;
      if (rule.itemId !== null && rule.itemId !== line.itemId) continue;
      if (rule.categoryId !== null && rule.categoryId !== item?.categoryId) {
        continue;
      }
      if (!breaksSalesRule(condition, rule.value, line)) continue;
      const label = item ? stockItemLabel(item) : null;
      const limit =
        condition === "not_sold" ||
        condition === "min_unit_price" ||
        rule.value === null
          ? null
          : roundDecimal(rule.value);
      problems.push({
        code: `sales_rule_${condition}`,
        severity: rule.severity,
        message: `${rule.message ?? ruleText(condition, label ?? "This line", limit)} (rule "${rule.name}").`,
        values: {
          rule: rule.name,
          item: label,
          limit,
          text: rule.message,
        },
        target: { type: SALES_LINE_TARGET, id: line.id },
      });
    }
  }
  return problems;
}

import {
  compareDecimal,
  decimalPlaces,
  isDecimalString,
  roundDecimal,
} from "@margaya/apps";
import { and, asc, eq, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { knownType } from "../customer/customers";
import { loadCustomer } from "../customer/service";
import db from "../database";
import {
  customerTable,
  guardRuleTable,
  itemCategoryTable,
  itemTable,
  type SalesRuleCondition,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { bad, cleanLine, requiredLine } from "../supplier/clean";
import { salesSettingsChanged } from "./settings";

// The sales rules people write (Sales, Settings). rules.ts runs them.

type Caller = { workspaceId: string; userId: string };

export const MAX_SALES_RULES = 200;
const RULE_NOT_FOUND = "Rule not found";

export type SalesRuleInput = {
  name: string;
  condition: SalesRuleCondition;
  /** The limit; not for not_sold. */
  value?: string | null;
  itemId?: string | null;
  categoryId?: string | null;
  customerId?: string | null;
  customerType?: string | null;
  /** Shown instead of the standard sentence. */
  message?: string | null;
  severity: "warn" | "block";
  active?: boolean;
};

/**
 * Every sales rule. The value of a lowest price is a sales price: without
 * `seesPrices` it is null.
 */
export async function listSalesRules(workspaceId: string, seesPrices: boolean) {
  const rows = await db
    .select({
      rule: guardRuleTable,
      item: {
        id: itemTable.id,
        number: itemTable.number,
        revision: itemTable.revision,
        name: itemTable.name,
      },
      category: { id: itemCategoryTable.id, name: itemCategoryTable.name },
      customer: {
        id: customerTable.id,
        number: customerTable.number,
        name: customerTable.name,
      },
    })
    .from(guardRuleTable)
    .leftJoin(itemTable, eq(itemTable.id, guardRuleTable.itemId))
    .leftJoin(
      itemCategoryTable,
      eq(itemCategoryTable.id, guardRuleTable.categoryId),
    )
    .leftJoin(customerTable, eq(customerTable.id, guardRuleTable.customerId))
    .where(
      and(
        eq(guardRuleTable.workspaceId, workspaceId),
        eq(guardRuleTable.kind, "sales"),
      ),
    )
    .orderBy(asc(sql`lower(${guardRuleTable.name})`), asc(guardRuleTable.id));
  return {
    rules: rows.map(({ rule, item, category, customer }) => ({
      id: rule.id,
      name: rule.name,
      // The table's check keeps a condition on every sales rule.
      condition: rule.condition ?? ("not_sold" as const),
      value:
        rule.value === null ||
        (rule.condition === "min_unit_price" && !seesPrices)
          ? null
          : roundDecimal(rule.value),
      item,
      category,
      customer,
      customerType: rule.customerType,
      message: rule.message,
      severity: rule.severity,
      active: rule.active,
    })),
  };
}

function cleanValue(
  condition: SalesRuleCondition,
  raw: string | null,
): string | null {
  if (condition === "not_sold") return null;
  const text = (raw ?? "").trim();
  if (
    !isDecimalString(text) ||
    compareDecimal(text, "0") < 0 ||
    decimalPlaces(text) > 6 ||
    compareDecimal(text, "999999999999") > 0
  ) {
    bad("value: a number, 0 or more");
  }
  if (condition === "max_discount_percent" && compareDecimal(text, "100") > 0) {
    bad("value: a percentage from 0 to 100");
  }
  if (condition === "quantity_multiple" && compareDecimal(text, "0") === 0) {
    bad("value: more than 0");
  }
  return roundDecimal(text);
}

/** Item or category, customer or type: at most one of each, and real ones. */
async function cleanTarget(
  executor: Executor,
  workspaceId: string,
  input: Pick<
    SalesRuleInput,
    "itemId" | "categoryId" | "customerId" | "customerType"
  >,
) {
  if (input.itemId && input.categoryId) {
    bad("Choose an item or a category, not both");
  }
  if (input.customerId && input.customerType) {
    bad("Choose a customer or a customer type, not both");
  }
  for (const [id, table, message] of [
    [input.itemId, itemTable, "Item not found"],
    [input.categoryId, itemCategoryTable, "Category not found"],
  ] as const) {
    if (!id) continue;
    const [row] = await executor
      .select({ id: table.id })
      .from(table)
      .where(and(eq(table.id, id), eq(table.workspaceId, workspaceId)))
      .limit(1);
    if (!row) throw new HTTPException(404, { message });
  }
  if (input.customerId) {
    await loadCustomer(executor, workspaceId, input.customerId);
  }
  const type = cleanLine(input.customerType, "customerType", 60);
  return {
    itemId: input.itemId || null,
    categoryId: input.categoryId || null,
    customerId: input.customerId || null,
    customerType: type ? await knownType(executor, workspaceId, type) : null,
  };
}

export async function createSalesRule(call: Caller, input: SalesRuleInput) {
  const { workspaceId, userId } = call;
  const target = await cleanTarget(db, workspaceId, input);
  const value = cleanValue(input.condition, input.value ?? null);
  const [known] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(guardRuleTable)
    .where(
      and(
        eq(guardRuleTable.workspaceId, workspaceId),
        eq(guardRuleTable.kind, "sales"),
      ),
    );
  if ((known?.count ?? 0) >= MAX_SALES_RULES) {
    throw new HTTPException(409, {
      message: `A workspace has at most ${MAX_SALES_RULES} sales rules`,
    });
  }
  await db.insert(guardRuleTable).values({
    workspaceId,
    kind: "sales",
    name: requiredLine(input.name, "name", 120),
    condition: input.condition,
    value,
    ...target,
    message: cleanLine(input.message, "message", 300),
    severity: input.severity,
    active: input.active ?? true,
    createdBy: userId,
  });
  await salesSettingsChanged(call, ["rules"]);
}

const ruleIs = (workspaceId: string, ruleId: string) =>
  and(
    eq(guardRuleTable.id, ruleId),
    eq(guardRuleTable.workspaceId, workspaceId),
    eq(guardRuleTable.kind, "sales"),
  );

export async function updateSalesRule(
  call: Caller,
  ruleId: string,
  patch: Partial<SalesRuleInput>,
  /** Throws for someone who may not touch the limit of a lowest price. */
  assertMayPrice: () => Promise<void>,
) {
  const { workspaceId } = call;
  await db.transaction(async (tx) => {
    const [rule] = await tx
      .select()
      .from(guardRuleTable)
      .where(ruleIs(workspaceId, ruleId))
      .for("update");
    if (!rule) throw new HTTPException(404, { message: RULE_NOT_FOUND });
    const retarget = (
      ["itemId", "categoryId", "customerId", "customerType"] as const
    ).some((key) => patch[key] !== undefined);
    const condition = patch.condition ?? rule.condition ?? "not_sold";
    if (
      rule.condition === "min_unit_price" &&
      (patch.value !== undefined || patch.condition !== undefined)
    ) {
      await assertMayPrice();
    }
    await tx
      .update(guardRuleTable)
      .set({
        ...(patch.name === undefined
          ? {}
          : { name: requiredLine(patch.name, "name", 120) }),
        ...(patch.condition === undefined && patch.value === undefined
          ? {}
          : {
              condition,
              value: cleanValue(
                condition,
                patch.value === undefined ? rule.value : patch.value,
              ),
            }),
        ...(retarget
          ? await cleanTarget(tx, workspaceId, {
              itemId: patch.itemId === undefined ? rule.itemId : patch.itemId,
              categoryId:
                patch.categoryId === undefined
                  ? rule.categoryId
                  : patch.categoryId,
              customerId:
                patch.customerId === undefined
                  ? rule.customerId
                  : patch.customerId,
              customerType:
                patch.customerType === undefined
                  ? rule.customerType
                  : patch.customerType,
            })
          : {}),
        ...(patch.message === undefined
          ? {}
          : { message: cleanLine(patch.message, "message", 300) }),
        ...(patch.severity ? { severity: patch.severity } : {}),
        ...(patch.active === undefined ? {} : { active: patch.active }),
        updatedAt: new Date(),
      })
      .where(eq(guardRuleTable.id, rule.id));
  });
  await salesSettingsChanged(call, ["rules"]);
}

export async function deleteSalesRule(call: Caller, ruleId: string) {
  const [row] = await db
    .delete(guardRuleTable)
    .where(ruleIs(call.workspaceId, ruleId))
    .returning({ id: guardRuleTable.id });
  if (!row) throw new HTTPException(404, { message: RULE_NOT_FOUND });
  await salesSettingsChanged(call, ["rules"]);
}

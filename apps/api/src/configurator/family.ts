import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  checkRuleExpression,
  FormulaError,
  parseRuleText,
  type RuleValueType,
} from "../custom-field/formula";
import db from "../database";
import {
  type ConfiguratorParameterType,
  type ConfiguratorRuleExpressions,
  type ConfiguratorRuleKind,
  configuratorFamilyTable,
  configuratorGroupTable,
  configuratorParameterTable,
  configuratorRuleTable,
  itemMethodLineTable,
  itemMethodOperationTable,
  itemTable,
  unitTable,
} from "../database/schema";
import { publishEvent } from "../events";
import type { ItemRow } from "../item/items";
import { companyCurrency } from "../item-cost/service";
import { activeMethod } from "../work-order/method-copy";
import type {
  EngineLine,
  EngineOperation,
  EngineParameter,
  EngineRule,
} from "./engine";
import {
  CONFIGURATOR_EVENTS,
  MAX_GROUPS,
  MAX_LABEL,
  MAX_OPTIONS,
  MAX_PARAMETERS,
  MAX_RULES,
  MAX_TEXT,
  PARAMETER_KEY,
} from "./types";

// A configurable item's questions, groups and rules. Every change raises the
// family's revision (so a saved configuration is reused only for the rules
// it was made with) and tells open screens, ids only.

export const NOT_CONFIGURABLE =
  "This item is not configurable. Make it configurable first.";

type Executor = Pick<typeof db, "select">;

function bad(message: string): never {
  throw new HTTPException(400, { message });
}

function clean(
  value: string | null | undefined,
  field: string,
  max = MAX_LABEL,
): string | null {
  const text = value?.trim() ?? "";
  if (!text) return null;
  if (text.length > max) bad(`${field}: at most ${max} characters`);
  return text;
}

function required(
  value: string | null | undefined,
  field: string,
  max = MAX_LABEL,
) {
  const text = clean(value, field, max);
  if (!text) bad(`${field}: required`);
  return text;
}

function pgCode(error: unknown): string | undefined {
  const cause = (error as { cause?: { code?: string }; code?: string }) ?? {};
  return cause.code ?? cause.cause?.code;
}

export async function loadFamily(executor: Executor, itemId: string) {
  const [row] = await executor
    .select()
    .from(configuratorFamilyTable)
    .where(eq(configuratorFamilyTable.itemId, itemId))
    .limit(1);
  return row ?? null;
}

async function requireFamily(executor: Executor, itemId: string) {
  const family = await loadFamily(executor, itemId);
  if (!family) throw new HTTPException(409, { message: NOT_CONFIGURABLE });
  return family;
}

async function changed(workspaceId: string, itemId: string, userId: string) {
  await db
    .update(configuratorFamilyTable)
    .set({
      revision: sql`${configuratorFamilyTable.revision} + 1`,
      updatedAt: new Date(),
    })
    .where(eq(configuratorFamilyTable.itemId, itemId));
  await publishEvent(CONFIGURATOR_EVENTS.familyChanged, {
    workspaceId,
    itemId,
    userId,
  });
}

/** The questions, groups and rules of an item, in order. */
export async function familyDefinition(executor: Executor, itemId: string) {
  const [groups, parameters, rules] = await Promise.all([
    executor
      .select()
      .from(configuratorGroupTable)
      .where(eq(configuratorGroupTable.itemId, itemId))
      .orderBy(
        asc(configuratorGroupTable.position),
        asc(configuratorGroupTable.createdAt),
      ),
    executor
      .select()
      .from(configuratorParameterTable)
      .where(eq(configuratorParameterTable.itemId, itemId))
      .orderBy(
        asc(configuratorParameterTable.position),
        asc(configuratorParameterTable.createdAt),
      ),
    executor
      .select()
      .from(configuratorRuleTable)
      .where(eq(configuratorRuleTable.itemId, itemId))
      .orderBy(
        asc(configuratorRuleTable.position),
        asc(configuratorRuleTable.createdAt),
      ),
  ]);
  return { groups, parameters, rules };
}

export function engineParameters(
  rows: readonly (typeof configuratorParameterTable.$inferSelect)[],
): EngineParameter[] {
  return rows.map((row) => ({
    id: row.id,
    key: row.key,
    label: row.label,
    type: row.type,
    options: row.options,
    unit: row.unit,
    min: row.min,
    max: row.max,
    defaultValue: row.defaultValue,
    required: row.required,
  }));
}

export function engineRules(
  rows: readonly (typeof configuratorRuleTable.$inferSelect)[],
): EngineRule[] {
  return rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    label: row.label,
    componentItemId: row.componentItemId,
    operationName: row.operationName,
    parameterId: row.parameterId,
    expressions: row.expressions,
    options: row.options,
    message: row.message,
  }));
}

/** The item's active method as the engine reads it; null without one. */
export async function methodForEngine(
  executor: Executor,
  itemId: string,
): Promise<{
  method: { id: string; version: number };
  lines: EngineLine[];
  operations: EngineOperation[];
} | null> {
  const method = await activeMethod(executor as typeof db, itemId);
  if (!method) return null;
  const [lines, operations] = await Promise.all([
    executor
      .select({
        id: itemMethodLineTable.id,
        componentItemId: itemMethodLineTable.componentItemId,
        number: itemTable.number,
        name: itemTable.name,
        quantity: itemMethodLineTable.quantity,
        unitCode: unitTable.code,
        lineType: itemMethodLineTable.lineType,
        operationName: itemMethodOperationTable.name,
      })
      .from(itemMethodLineTable)
      .innerJoin(
        itemTable,
        eq(itemTable.id, itemMethodLineTable.componentItemId),
      )
      .leftJoin(unitTable, eq(unitTable.id, itemMethodLineTable.unitId))
      .leftJoin(
        itemMethodOperationTable,
        eq(itemMethodOperationTable.id, itemMethodLineTable.operationId),
      )
      .where(eq(itemMethodLineTable.methodId, method.id))
      .orderBy(asc(itemMethodLineTable.position), asc(itemMethodLineTable.id)),
    executor
      .select({
        id: itemMethodOperationTable.id,
        name: itemMethodOperationTable.name,
        setupMinutes: itemMethodOperationTable.setupMinutes,
        runMinutes: itemMethodOperationTable.runMinutes,
      })
      .from(itemMethodOperationTable)
      .where(eq(itemMethodOperationTable.methodId, method.id))
      .orderBy(
        asc(itemMethodOperationTable.position),
        asc(itemMethodOperationTable.id),
      ),
  ]);
  return {
    method,
    lines: lines.map((line) => ({
      ...line,
      quantity: String(Number(line.quantity)),
    })),
    operations: operations.map((op) => ({
      ...op,
      setupMinutes: String(Number(op.setupMinutes)),
      runMinutes: String(Number(op.runMinutes)),
    })),
  };
}

// --- the family -------------------------------------------------------------

/** Makes an item configurable: only an item that is made takes answers. */
export async function makeConfigurable(item: ItemRow, userId: string) {
  if (item.kind === "service" || item.supply !== "make") {
    throw new HTTPException(422, {
      message:
        "Only an item that is made (supply Make) can be configurable, because only a made line takes answers",
    });
  }
  const currency = await companyCurrency(db, item.workspaceId);
  await db
    .insert(configuratorFamilyTable)
    .values({
      workspaceId: item.workspaceId,
      itemId: item.id,
      currency,
      createdBy: userId,
    })
    .onConflictDoNothing();
  await publishEvent(CONFIGURATOR_EVENTS.familyChanged, {
    workspaceId: item.workspaceId,
    itemId: item.id,
    userId,
  });
}

/**
 * Stops configuring an item: its questions and rules go. Configurations
 * already on quote lines and work orders keep what they froze.
 */
export async function stopConfiguring(item: ItemRow, userId: string) {
  await db.transaction(async (tx) => {
    await tx
      .delete(configuratorRuleTable)
      .where(eq(configuratorRuleTable.itemId, item.id));
    await tx
      .delete(configuratorParameterTable)
      .where(eq(configuratorParameterTable.itemId, item.id));
    await tx
      .delete(configuratorGroupTable)
      .where(eq(configuratorGroupTable.itemId, item.id));
    await tx
      .delete(configuratorFamilyTable)
      .where(eq(configuratorFamilyTable.itemId, item.id));
  });
  await publishEvent(CONFIGURATOR_EVENTS.familyChanged, {
    workspaceId: item.workspaceId,
    itemId: item.id,
    userId,
  });
}

// --- groups -----------------------------------------------------------------

export async function saveGroup(
  item: ItemRow,
  userId: string,
  input: { groupId?: string; name: string; position?: number },
) {
  await requireFamily(db, item.id);
  const name = required(input.name, "name");
  if (input.groupId) {
    const [row] = await db
      .update(configuratorGroupTable)
      .set({
        name,
        ...(input.position !== undefined ? { position: input.position } : {}),
      })
      .where(
        and(
          eq(configuratorGroupTable.id, input.groupId),
          eq(configuratorGroupTable.itemId, item.id),
        ),
      )
      .returning({ id: configuratorGroupTable.id });
    if (!row) throw new HTTPException(404, { message: "Group not found" });
  } else {
    const groups = await db
      .select({ id: configuratorGroupTable.id })
      .from(configuratorGroupTable)
      .where(eq(configuratorGroupTable.itemId, item.id));
    if (groups.length >= MAX_GROUPS) {
      throw new HTTPException(422, {
        message: `An item has at most ${MAX_GROUPS} groups`,
      });
    }
    await db.insert(configuratorGroupTable).values({
      workspaceId: item.workspaceId,
      itemId: item.id,
      name,
      position: input.position ?? groups.length,
    });
  }
  await changed(item.workspaceId, item.id, userId);
}

/** Its questions stay, ungrouped. */
export async function deleteGroup(
  item: ItemRow,
  userId: string,
  groupId: string,
) {
  const [row] = await db
    .delete(configuratorGroupTable)
    .where(
      and(
        eq(configuratorGroupTable.id, groupId),
        eq(configuratorGroupTable.itemId, item.id),
      ),
    )
    .returning({ id: configuratorGroupTable.id });
  if (!row) throw new HTTPException(404, { message: "Group not found" });
  await changed(item.workspaceId, item.id, userId);
}

// --- questions --------------------------------------------------------------

export type ParameterInput = {
  key: string;
  label: string;
  type: ConfiguratorParameterType;
  groupId?: string | null;
  options?: string[];
  unit?: string | null;
  min?: string | null;
  max?: string | null;
  defaultValue?: string | null;
  required?: boolean;
  help?: string | null;
  position?: number;
};

function checkedNumber(value: string | null | undefined, field: string) {
  if (value === null || value === undefined || value.trim() === "") return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || Math.abs(parsed) > 1e12) {
    bad(`${field}: a number`);
  }
  return String(parsed);
}

async function cleanParameter(item: ItemRow, input: ParameterInput) {
  const key = input.key.trim().toLowerCase();
  if (!PARAMETER_KEY.test(key)) {
    bad(
      "key: start with a letter; then letters, digits or _ (at most 40), as rules will use it",
    );
  }
  if (["and", "or", "not", "true", "false", "yes", "no", "if"].includes(key)) {
    bad("key: this word is kept for rules");
  }
  const options =
    input.type === "choice"
      ? [...new Set((input.options ?? []).map((o) => o.trim()).filter(Boolean))]
      : [];
  if (input.type === "choice" && options.length === 0) {
    bad("options: a choice needs at least one option");
  }
  if (options.length > MAX_OPTIONS) bad(`options: at most ${MAX_OPTIONS}`);
  if (options.some((o) => o.length > MAX_LABEL)) {
    bad(`options: each at most ${MAX_LABEL} characters`);
  }
  const min = input.type === "number" ? checkedNumber(input.min, "min") : null;
  const max = input.type === "number" ? checkedNumber(input.max, "max") : null;
  if (min !== null && max !== null && Number(min) > Number(max)) {
    bad("min: not above max");
  }
  let defaultValue = clean(input.defaultValue, "defaultValue");
  if (defaultValue !== null) {
    if (input.type === "number")
      defaultValue = checkedNumber(defaultValue, "defaultValue");
    if (
      input.type === "boolean" &&
      !["yes", "no", "true", "false"].includes(
        defaultValue?.toLowerCase() ?? "",
      )
    ) {
      bad("defaultValue: yes or no");
    }
    if (
      input.type === "choice" &&
      !options.some((o) => o.toLowerCase() === defaultValue?.toLowerCase())
    ) {
      bad("defaultValue: one of the options");
    }
  }
  if (input.groupId) {
    const [group] = await db
      .select({ id: configuratorGroupTable.id })
      .from(configuratorGroupTable)
      .where(
        and(
          eq(configuratorGroupTable.id, input.groupId),
          eq(configuratorGroupTable.itemId, item.id),
        ),
      )
      .limit(1);
    if (!group) bad("groupId: not a group of this item");
  }
  return {
    key,
    label: required(input.label, "label"),
    type: input.type,
    groupId: input.groupId ?? null,
    options,
    unit: clean(input.unit, "unit", 20),
    min,
    max,
    defaultValue,
    required: input.required ?? true,
    help: clean(input.help, "help", MAX_TEXT),
  };
}

export async function saveParameter(
  item: ItemRow,
  userId: string,
  input: ParameterInput & { parameterId?: string },
) {
  await requireFamily(db, item.id);
  const values = await cleanParameter(item, input);
  try {
    if (input.parameterId) {
      const [before] = await db
        .select()
        .from(configuratorParameterTable)
        .where(
          and(
            eq(configuratorParameterTable.id, input.parameterId),
            eq(configuratorParameterTable.itemId, item.id),
          ),
        )
        .limit(1);
      if (!before)
        throw new HTTPException(404, { message: "Question not found" });
      if (before.key !== values.key || before.type !== values.type) {
        // Rules name questions by key and rely on their type.
        const rules = await db
          .select({
            id: configuratorRuleTable.id,
            expressions: configuratorRuleTable.expressions,
          })
          .from(configuratorRuleTable)
          .where(eq(configuratorRuleTable.itemId, item.id));
        const used = rules.some((rule) =>
          JSON.stringify(rule.expressions).includes(`"key":"${before.key}"`),
        );
        if (used) {
          throw new HTTPException(409, {
            message:
              "Rules use this question, so its key and type can't change. Change the rules first.",
          });
        }
      }
      await db
        .update(configuratorParameterTable)
        .set({
          ...values,
          ...(input.position !== undefined ? { position: input.position } : {}),
          updatedAt: new Date(),
        })
        .where(eq(configuratorParameterTable.id, before.id));
    } else {
      const [{ n } = { n: 0 }] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(configuratorParameterTable)
        .where(eq(configuratorParameterTable.itemId, item.id));
      if (n >= MAX_PARAMETERS) {
        throw new HTTPException(422, {
          message: `An item has at most ${MAX_PARAMETERS} questions`,
        });
      }
      await db.insert(configuratorParameterTable).values({
        ...values,
        workspaceId: item.workspaceId,
        itemId: item.id,
        position: input.position ?? n,
      });
    }
  } catch (error) {
    if (pgCode(error) === "23505") {
      throw new HTTPException(409, {
        message: "Another question of this item uses this key",
      });
    }
    throw error;
  }
  await changed(item.workspaceId, item.id, userId);
}

export async function deleteParameter(
  item: ItemRow,
  userId: string,
  parameterId: string,
) {
  const [parameter] = await db
    .select()
    .from(configuratorParameterTable)
    .where(
      and(
        eq(configuratorParameterTable.id, parameterId),
        eq(configuratorParameterTable.itemId, item.id),
      ),
    )
    .limit(1);
  if (!parameter)
    throw new HTTPException(404, { message: "Question not found" });
  const rules = await db
    .select({ expressions: configuratorRuleTable.expressions })
    .from(configuratorRuleTable)
    .where(eq(configuratorRuleTable.itemId, item.id));
  if (
    rules.some((rule) =>
      JSON.stringify(rule.expressions).includes(`"key":"${parameter.key}"`),
    )
  ) {
    throw new HTTPException(409, {
      message: "Rules use this question. Change or remove those rules first.",
    });
  }
  await db
    .delete(configuratorParameterTable)
    .where(eq(configuratorParameterTable.id, parameter.id));
  await changed(item.workspaceId, item.id, userId);
}

// --- rules ------------------------------------------------------------------

export type RuleInput = {
  kind: ConfiguratorRuleKind;
  label?: string | null;
  componentItemId?: string | null;
  operationName?: string | null;
  parameterId?: string | null;
  expressions?: Partial<
    Record<keyof ConfiguratorRuleExpressions, string | null>
  >;
  options?: string[];
  message?: string | null;
  position?: number;
};

const EXPRESSIONS_OF: Record<
  ConfiguratorRuleKind,
  (keyof ConfiguratorRuleExpressions)[]
> = {
  line: ["when", "quantity"],
  operation: ["when", "setup", "run"],
  price: ["when", "amount"],
  allowed: ["when", "min", "max"],
};

/** Reads and checks one expression; 400 naming the field when it is wrong. */
export function compileExpression(
  text: string,
  field: string,
  types: (key: string) => RuleValueType | undefined,
  want: RuleValueType,
) {
  try {
    const tree = parseRuleText(text);
    checkRuleExpression(tree, types, want);
    return {
      text: text.trim(),
      tree: tree as unknown as Record<string, unknown>,
    };
  } catch (error) {
    if (error instanceof FormulaError) bad(`${field}: ${error.message}`);
    throw error;
  }
}

const TYPE_OF: Record<ConfiguratorParameterType, RuleValueType> = {
  number: "number",
  boolean: "boolean",
  choice: "text",
};

export async function parameterTypes(itemId: string, executor: Executor = db) {
  const rows = await executor
    .select({
      id: configuratorParameterTable.id,
      key: configuratorParameterTable.key,
      type: configuratorParameterTable.type,
      options: configuratorParameterTable.options,
    })
    .from(configuratorParameterTable)
    .where(eq(configuratorParameterTable.itemId, itemId));
  const types = new Map(rows.map((row) => [row.key, TYPE_OF[row.type]]));
  return { rows, lookup: (key: string) => types.get(key) };
}

async function cleanRule(item: ItemRow, input: RuleInput) {
  const { rows, lookup } = await parameterTypes(item.id);
  const allowedKeys = EXPRESSIONS_OF[input.kind];
  const expressions: ConfiguratorRuleExpressions = {};
  for (const [key, text] of Object.entries(input.expressions ?? {})) {
    if (!text?.trim()) continue;
    const name = key as keyof ConfiguratorRuleExpressions;
    if (!allowedKeys.includes(name))
      bad(`expressions.${key}: not used by this kind of rule`);
    expressions[name] = compileExpression(
      text,
      `expressions.${key}`,
      lookup,
      name === "when" ? "boolean" : "number",
    );
  }
  let componentItemId: string | null = null;
  let operationName: string | null = null;
  let parameterId: string | null = null;
  let options: string[] = [];
  switch (input.kind) {
    case "line": {
      if (!input.componentItemId)
        bad("componentItemId: choose the BOM line's part");
      const [component] = await db
        .select({ id: itemTable.id })
        .from(itemTable)
        .where(
          and(
            eq(itemTable.id, input.componentItemId),
            eq(itemTable.workspaceId, item.workspaceId),
          ),
        )
        .limit(1);
      if (!component) bad("componentItemId: item not found");
      componentItemId = component.id;
      break;
    }
    case "operation":
      operationName = required(input.operationName, "operationName", 200);
      if (!expressions.when && !expressions.setup && !expressions.run) {
        bad("expressions: give a test or a time");
      }
      break;
    case "price":
      if (!expressions.amount) bad("expressions.amount: required");
      break;
    case "allowed": {
      const parameter = rows.find((row) => row.id === input.parameterId);
      if (!parameter) bad("parameterId: not a question of this item");
      parameterId = parameter.id;
      if (parameter.type === "number") {
        if (!expressions.min && !expressions.max) {
          bad("expressions: give a lowest or a highest value");
        }
      } else if (parameter.type === "choice") {
        const known = new Map(
          parameter.options.map((o) => [o.toLowerCase(), o]),
        );
        options = [
          ...new Set(
            (input.options ?? []).map(
              (o) =>
                known.get(o.trim().toLowerCase()) ??
                bad(`options: "${o}" is not a choice of this question`),
            ),
          ),
        ];
        if (options.length === 0) bad("options: choose the options allowed");
        delete expressions.min;
        delete expressions.max;
      } else {
        bad("parameterId: a yes or no question has nothing to narrow");
      }
      break;
    }
  }
  return {
    kind: input.kind,
    label: clean(input.label, "label"),
    componentItemId,
    operationName,
    parameterId,
    expressions,
    options,
    message: clean(input.message, "message", 300),
  };
}

/** Who can't see sales prices can't write a price rule, or replace one. */
async function checkPriceRule(
  item: ItemRow,
  prices: boolean,
  ruleId?: string,
  kind?: ConfiguratorRuleKind,
) {
  if (prices) return;
  let refused = kind === "price";
  if (!refused && ruleId) {
    const [row] = await db
      .select({ kind: configuratorRuleTable.kind })
      .from(configuratorRuleTable)
      .where(
        and(
          eq(configuratorRuleTable.id, ruleId),
          eq(configuratorRuleTable.itemId, item.id),
        ),
      )
      .limit(1);
    refused = row?.kind === "price";
  }
  if (refused) {
    throw new HTTPException(403, {
      message: "A price rule needs the right to see sales prices",
    });
  }
}

export async function saveRule(
  item: ItemRow,
  userId: string,
  input: RuleInput & { ruleId?: string },
  /** Whether the caller sees sales prices. */
  prices: boolean,
) {
  await requireFamily(db, item.id);
  await checkPriceRule(item, prices, input.ruleId, input.kind);
  const values = await cleanRule(item, input);
  if (input.ruleId) {
    const [row] = await db
      .update(configuratorRuleTable)
      .set({
        ...values,
        ...(input.position !== undefined ? { position: input.position } : {}),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(configuratorRuleTable.id, input.ruleId),
          eq(configuratorRuleTable.itemId, item.id),
        ),
      )
      .returning({ id: configuratorRuleTable.id });
    if (!row) throw new HTTPException(404, { message: "Rule not found" });
  } else {
    const [{ n } = { n: 0 }] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(configuratorRuleTable)
      .where(eq(configuratorRuleTable.itemId, item.id));
    if (n >= MAX_RULES) {
      throw new HTTPException(422, {
        message: `An item has at most ${MAX_RULES} rules`,
      });
    }
    await db.insert(configuratorRuleTable).values({
      ...values,
      workspaceId: item.workspaceId,
      itemId: item.id,
      position: input.position ?? n,
    });
  }
  await changed(item.workspaceId, item.id, userId);
}

export async function deleteRule(
  item: ItemRow,
  userId: string,
  ruleId: string,
  /** Whether the caller sees sales prices. */
  prices: boolean,
) {
  await checkPriceRule(item, prices, ruleId);
  const [row] = await db
    .delete(configuratorRuleTable)
    .where(
      and(
        eq(configuratorRuleTable.id, ruleId),
        eq(configuratorRuleTable.itemId, item.id),
      ),
    )
    .returning({ id: configuratorRuleTable.id });
  if (!row) throw new HTTPException(404, { message: "Rule not found" });
  await changed(item.workspaceId, item.id, userId);
}

// --- reads ------------------------------------------------------------------

/** The configurable items of a workspace, for the configurator list. */
export async function listFamilies(workspaceId: string) {
  return db
    .select({
      itemId: itemTable.id,
      number: itemTable.number,
      revision: itemTable.revision,
      name: itemTable.name,
      revisionNumber: configuratorFamilyTable.revision,
      parameterCount: sql<number>`(select count(*)::int from ${configuratorParameterTable} where ${configuratorParameterTable.itemId} = ${itemTable.id})`,
      ruleCount: sql<number>`(select count(*)::int from ${configuratorRuleTable} where ${configuratorRuleTable.itemId} = ${itemTable.id})`,
      updatedAt: configuratorFamilyTable.updatedAt,
    })
    .from(configuratorFamilyTable)
    .innerJoin(itemTable, eq(itemTable.id, configuratorFamilyTable.itemId))
    .where(eq(configuratorFamilyTable.workspaceId, workspaceId))
    .orderBy(asc(itemTable.number));
}

/** Names of items used by line rules, for the screens. */
export async function componentNames(ids: readonly string[]) {
  if (ids.length === 0)
    return new Map<string, { number: string; name: string }>();
  const rows = await db
    .select({
      id: itemTable.id,
      number: itemTable.number,
      name: itemTable.name,
    })
    .from(itemTable)
    .where(inArray(itemTable.id, [...ids]));
  return new Map(rows.map(({ id, ...row }) => [id, row]));
}

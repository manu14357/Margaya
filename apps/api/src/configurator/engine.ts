import { createHash } from "node:crypto";
import { roundDecimal } from "@margaya/apps";
import {
  evaluateRule,
  type RuleExpression,
  type RuleValue,
} from "../custom-field/formula";
import type {
  ConfiguratorParameterType,
  ConfiguratorRuleExpressions,
  ConfiguratorRuleKind,
  ConfiguredBomLine,
  ConfiguredOperation,
  ConfiguredPriceLine,
} from "../database/schema";

// The configurator's one engine, with no database: a family's questions
// and rules, the item's method and a set of answers go in; the checked
// answers, the BOM lines and operations that apply (with their quantities
// and minutes) and the price change come out. Rules are expression trees of
// the safe engine (custom-field/formula.ts); nothing runs as code.
//
// - A line or operation without a rule always applies as it is. With rules,
//   the first one (by position) whose test holds decides; none: left out.
// - A quantity of 0 leaves the line out; below 0 is a problem.
// - An "allowed" rule narrows a question while its test holds.
// - A missing answer makes a test "no" and a number a problem.

export type EngineParameter = {
  id: string;
  key: string;
  label: string;
  type: ConfiguratorParameterType;
  options: string[];
  unit: string | null;
  min: string | null;
  max: string | null;
  defaultValue: string | null;
  required: boolean;
};

export type EngineRule = {
  id: string;
  kind: ConfiguratorRuleKind;
  label: string | null;
  componentItemId: string | null;
  operationName: string | null;
  parameterId: string | null;
  expressions: ConfiguratorRuleExpressions;
  options: string[];
  message: string | null;
};

export type EngineLine = {
  /** The method line. */
  id: string;
  componentItemId: string;
  number: string;
  name: string;
  quantity: string;
  unitCode: string | null;
  lineType: string;
  operationName: string | null;
};

export type EngineOperation = {
  id: string;
  name: string;
  setupMinutes: string;
  runMinutes: string;
};

export type EngineInput = {
  parameters: readonly EngineParameter[];
  rules: readonly EngineRule[];
  lines: readonly EngineLine[];
  operations: readonly EngineOperation[];
  answers: Readonly<Record<string, unknown>>;
};

export type EngineProblem = {
  /** The question it is about, when there is one. */
  key: string | null;
  ruleId: string | null;
  message: string;
};

export type AllowedRange = {
  key: string;
  min: number | null;
  max: number | null;
  options: string[] | null;
};

export type EngineAnswer = string | number | boolean;

export type EngineResult = {
  answers: Record<string, EngineAnswer>;
  problems: EngineProblem[];
  allowed: AllowedRange[];
  bom: (ConfiguredBomLine & { ruleId: string | null; lineId: string })[];
  leftOut: { componentItemId: string; number: string; name: string }[];
  routing: (ConfiguredOperation & { ruleId: string | null })[];
  operationsLeftOut: string[];
  priceLines: ConfiguredPriceLine[];
  priceAdjustment: string;
  summary: string;
  /** Rules whose line or operation is not in the method. */
  unmatchedRules: string[];
};

const YES = new Set(["true", "yes", "1", "on"]);
const NO = new Set(["false", "no", "0", "off"]);

/** A number as a decimal string, at most 6 places, no exponent. */
export function decimalOf(value: number): string {
  return roundDecimal(value.toFixed(6), 6);
}

function readAnswer(
  parameter: EngineParameter,
  raw: unknown,
): { value: EngineAnswer | null; problem?: string } {
  if (raw === undefined || raw === null || raw === "") return { value: null };
  switch (parameter.type) {
    case "number": {
      const value =
        typeof raw === "number"
          ? raw
          : typeof raw === "string"
            ? Number(raw.trim().replace(",", "."))
            : Number.NaN;
      if (!Number.isFinite(value) || Math.abs(value) > 1e12) {
        return { value: null, problem: `${parameter.label}: give a number` };
      }
      return { value };
    }
    case "boolean": {
      if (typeof raw === "boolean") return { value: raw };
      const text = String(raw).trim().toLowerCase();
      if (YES.has(text)) return { value: true };
      if (NO.has(text)) return { value: false };
      return { value: null, problem: `${parameter.label}: answer yes or no` };
    }
    case "choice": {
      const text = String(raw).trim().toLowerCase();
      const option = parameter.options.find(
        (entry) => entry.toLowerCase() === text,
      );
      if (!option) {
        return {
          value: null,
          problem: `${parameter.label}: choose one of ${parameter.options.join(", ")}`,
        };
      }
      return { value: option };
    }
  }
}

function tree(
  rule: EngineRule,
  key: keyof ConfiguratorRuleExpressions,
): RuleExpression | null {
  return (rule.expressions[key]?.tree as RuleExpression | undefined) ?? null;
}

/** True when the rule's test holds (no test: always). */
function holds(rule: EngineRule, values: Record<string, RuleValue>) {
  const when = tree(rule, "when");
  if (!when) return true;
  return evaluateRule(when, values) === true;
}

function numberOf(
  rule: EngineRule,
  key: keyof ConfiguratorRuleExpressions,
  values: Record<string, RuleValue>,
): number | null | undefined {
  const expression = tree(rule, key);
  if (!expression) return undefined;
  const value = evaluateRule(expression, values);
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function describe(rule: EngineRule, fallback: string) {
  return rule.label?.trim() || fallback;
}

function formatAnswer(parameter: EngineParameter, value: EngineAnswer) {
  if (typeof value === "boolean") return value ? "yes" : "no";
  const text = typeof value === "number" ? decimalOf(value) : value;
  return parameter.unit ? `${text} ${parameter.unit}` : text;
}

const sameName = (a: string, b: string) =>
  a.trim().toLowerCase() === b.trim().toLowerCase();

export function runConfiguration(input: EngineInput): EngineResult {
  const problems: EngineProblem[] = [];
  const answers: Record<string, EngineAnswer> = {};
  const values: Record<string, RuleValue> = {};
  const byId = new Map(input.parameters.map((p) => [p.id, p]));

  for (const parameter of input.parameters) {
    const raw =
      input.answers[parameter.key] === undefined
        ? parameter.defaultValue
        : input.answers[parameter.key];
    const { value, problem } = readAnswer(parameter, raw);
    if (problem) {
      problems.push({ key: parameter.key, ruleId: null, message: problem });
      continue;
    }
    if (value === null) {
      values[parameter.key] = null;
      if (parameter.required) {
        problems.push({
          key: parameter.key,
          ruleId: null,
          message: `${parameter.label}: an answer is needed`,
        });
      }
      continue;
    }
    if (typeof value === "number") {
      const below = parameter.min !== null && value < Number(parameter.min);
      const above = parameter.max !== null && value > Number(parameter.max);
      if (below || above) {
        problems.push({
          key: parameter.key,
          ruleId: null,
          message: `${parameter.label}: from ${parameter.min === null ? "any" : roundDecimal(parameter.min)} to ${parameter.max === null ? "any" : roundDecimal(parameter.max)}`,
        });
      }
    }
    answers[parameter.key] = value;
    values[parameter.key] = value;
  }

  // What the "allowed" rules leave open, per question.
  const ranges = new Map<string, AllowedRange>();
  for (const parameter of input.parameters) {
    ranges.set(parameter.key, {
      key: parameter.key,
      min: parameter.min === null ? null : Number(parameter.min),
      max: parameter.max === null ? null : Number(parameter.max),
      options: parameter.type === "choice" ? [...parameter.options] : null,
    });
  }
  for (const rule of input.rules) {
    if (rule.kind !== "allowed" || !rule.parameterId) continue;
    const parameter = byId.get(rule.parameterId);
    if (!parameter || !holds(rule, values)) continue;
    const range = ranges.get(parameter.key) as AllowedRange;
    if (parameter.type === "number") {
      const min = numberOf(rule, "min", values);
      const max = numberOf(rule, "max", values);
      if (typeof min === "number") {
        range.min = range.min === null ? min : Math.max(range.min, min);
      }
      if (typeof max === "number") {
        range.max = range.max === null ? max : Math.min(range.max, max);
      }
    } else if (parameter.type === "choice" && rule.options.length > 0) {
      const allowed = new Set(rule.options.map((o) => o.toLowerCase()));
      range.options = (range.options ?? []).filter((o) =>
        allowed.has(o.toLowerCase()),
      );
    }
    const value = answers[parameter.key];
    if (value === undefined) continue;
    const outside =
      typeof value === "number"
        ? (range.min !== null && value < range.min) ||
          (range.max !== null && value > range.max)
        : typeof value === "string" && range.options
          ? !range.options.includes(value)
          : false;
    if (outside) {
      const fallback =
        typeof value === "number"
          ? `${parameter.label}: from ${range.min === null ? "any" : decimalOf(range.min)} to ${range.max === null ? "any" : decimalOf(range.max)} here`
          : `${parameter.label}: choose one of ${(range.options ?? []).join(", ")} here`;
      problems.push({
        key: parameter.key,
        ruleId: rule.id,
        message: rule.message?.trim() || fallback,
      });
    }
  }

  const lineRules = input.rules.filter((rule) => rule.kind === "line");
  const operationRules = input.rules.filter(
    (rule) => rule.kind === "operation",
  );
  const unmatched = new Set<string>();
  for (const rule of lineRules) {
    if (
      !input.lines.some((line) => line.componentItemId === rule.componentItemId)
    ) {
      unmatched.add(rule.id);
    }
  }
  for (const rule of operationRules) {
    if (
      !rule.operationName ||
      !input.operations.some((op) =>
        sameName(op.name, rule.operationName as string),
      )
    ) {
      unmatched.add(rule.id);
    }
  }

  const bom: EngineResult["bom"] = [];
  const leftOut: EngineResult["leftOut"] = [];
  for (const line of input.lines) {
    const rules = lineRules.filter(
      (rule) => rule.componentItemId === line.componentItemId,
    );
    const rule = rules.find((entry) => holds(entry, values));
    if (rules.length > 0 && !rule) {
      leftOut.push(line);
      continue;
    }
    let quantity = line.quantity;
    if (rule) {
      const computed = numberOf(rule, "quantity", values);
      if (computed === null) {
        problems.push({
          key: null,
          ruleId: rule.id,
          message: `${describe(rule, line.name)}: the quantity can't be worked out from these answers`,
        });
        continue;
      }
      if (typeof computed === "number") {
        if (computed < 0) {
          problems.push({
            key: null,
            ruleId: rule.id,
            message: `${describe(rule, line.name)}: the quantity is below zero`,
          });
          continue;
        }
        if (computed === 0) {
          leftOut.push(line);
          continue;
        }
        quantity = decimalOf(computed);
        if (quantity === "0") {
          leftOut.push(line);
          continue;
        }
      }
    }
    bom.push({
      componentItemId: line.componentItemId,
      number: line.number,
      name: line.name,
      quantity,
      unitCode: line.unitCode,
      lineType: line.lineType,
      operationName: line.operationName,
      ruleId: rule?.id ?? null,
      lineId: line.id,
    });
  }

  const routing: EngineResult["routing"] = [];
  const operationsLeftOut: string[] = [];
  for (const operation of input.operations) {
    const rules = operationRules.filter(
      (rule) =>
        rule.operationName && sameName(rule.operationName, operation.name),
    );
    const rule = rules.find((entry) => holds(entry, values));
    if (rules.length > 0 && !rule) {
      operationsLeftOut.push(operation.name);
      continue;
    }
    let { setupMinutes, runMinutes } = operation;
    if (rule) {
      let failed = false;
      for (const [key, set] of [
        ["setup", (v: string) => (setupMinutes = v)],
        ["run", (v: string) => (runMinutes = v)],
      ] as const) {
        const computed = numberOf(rule, key, values);
        if (computed === undefined) continue;
        if (computed === null || computed < 0) {
          problems.push({
            key: null,
            ruleId: rule.id,
            message: `${describe(rule, operation.name)}: the ${key === "setup" ? "setup" : "run"} time can't be worked out from these answers`,
          });
          failed = true;
          continue;
        }
        set(decimalOf(computed));
      }
      if (failed) continue;
    }
    routing.push({
      methodOperationId: operation.id,
      name: operation.name,
      setupMinutes,
      runMinutes,
      ruleId: rule?.id ?? null,
    });
  }

  const priceLines: ConfiguredPriceLine[] = [];
  let total = 0;
  for (const rule of input.rules) {
    if (rule.kind !== "price" || !holds(rule, values)) continue;
    const amount = numberOf(rule, "amount", values);
    if (amount === null || amount === undefined) {
      problems.push({
        key: null,
        ruleId: rule.id,
        // Without the rule's name: people who can't see prices read this too.
        message: "The price change can't be worked out from these answers",
      });
      continue;
    }
    total += amount;
    priceLines.push({
      label: describe(rule, "Price change"),
      amount: decimalOf(amount),
    });
  }

  const summary = input.parameters
    .filter((parameter) => answers[parameter.key] !== undefined)
    .map(
      (parameter) =>
        `${parameter.label} ${formatAnswer(parameter, answers[parameter.key] as EngineAnswer)}`,
    )
    .join(" · ")
    .slice(0, 500);

  return {
    answers,
    problems,
    allowed: [...ranges.values()],
    bom,
    leftOut,
    routing,
    operationsLeftOut,
    priceLines,
    priceAdjustment: decimalOf(total),
    summary,
    unmatchedRules: [...unmatched],
  };
}

/**
 * The key two configurations share exactly when they hold the same answers
 * for the same rules, method and kits. Unset answers are left out, so absent,
 * null and blank are one. A kit's new version changes the parts an order
 * gets while the item's own method stays the same, so the kits count too.
 */
export function answersHash(input: {
  answers: Readonly<Record<string, EngineAnswer>>;
  familyRevision: number;
  methodId: string | null;
  kitMethodIds: readonly string[];
}): string {
  const sorted = Object.keys(input.answers)
    .sort()
    .map((key) => [key, input.answers[key]]);
  return createHash("sha256")
    .update(
      JSON.stringify({
        answers: sorted,
        revision: input.familyRevision,
        method: input.methodId,
        kits: [...new Set(input.kitMethodIds)].sort(),
      }),
    )
    .digest("hex");
}

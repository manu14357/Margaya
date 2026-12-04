// Formula fields: the definition the API stores (a small JSON tree, never
// code) and the builder's helpers. The calculation parser reads text such as
// `[Quantity] * [Unit cost] + 10` into that tree; nothing here evaluates it,
// the server computes every value.

export const TASK_DATE_KEYS = [
  "startDate",
  "dueDate",
  "createdAt",
  "completedAt",
] as const;
export type TaskDateKey = (typeof TASK_DATE_KEYS)[number];

export const DAY_UNITS = ["days", "businessDays"] as const;
export type DayUnit = (typeof DAY_UNITS)[number];

export const ARITHMETIC_OPS = [
  "add",
  "subtract",
  "multiply",
  "divide",
] as const;
export type ArithmeticOp = (typeof ARITHMETIC_OPS)[number];

export type FormulaExpression =
  | { type: "number"; value: number }
  | { type: "field"; fieldId: string }
  | { type: "taskDate"; date: TaskDateKey }
  | {
      type: "arithmetic";
      op: ArithmeticOp;
      left: FormulaExpression;
      right: FormulaExpression;
    }
  | {
      type: "addDays";
      date: FormulaExpression;
      days: FormulaExpression;
      unit: DayUnit;
    }
  | {
      type: "daysBetween";
      from: FormulaExpression;
      to: FormulaExpression;
      unit: DayUnit;
    };

export type FormulaResult = "number" | "date";
export type FormulaDefinition = {
  result: FormulaResult;
  expression: FormulaExpression;
};

/** The API's limits, checked here too so the builder can say why early. */
export const MAX_FORMULA_DEPTH = 8;
export const MAX_FORMULA_NODES = 40;
export const MAX_FORMULA_FIELDS = 10;
export const MAX_FORMULA_CONSTANT = 1e12;
const MAX_EXPRESSION_LENGTH = 500;

type FieldLike = { id: string; name: string; type: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A field's formula as the API sent it, or null when absent or unreadable. */
export function readFormula(field: unknown): FormulaDefinition | null {
  if (!isRecord(field)) return null;
  const formula = field.formula;
  if (!isRecord(formula) || !isRecord(formula.expression)) return null;
  const result = formula.result === "date" ? "date" : "number";
  return {
    result,
    expression: formula.expression as FormulaExpression,
  };
}

/** What a formula field holds: a number or a day. */
export function formulaResultOf(field: unknown): FormulaResult | null {
  return readFormula(field)?.result ?? null;
}

export function countNodes(expression: FormulaExpression): number {
  switch (expression.type) {
    case "arithmetic":
      return 1 + countNodes(expression.left) + countNodes(expression.right);
    case "addDays":
      return 1 + countNodes(expression.date) + countNodes(expression.days);
    case "daysBetween":
      return 1 + countNodes(expression.from) + countNodes(expression.to);
    default:
      return 1;
  }
}

export function depthOf(expression: FormulaExpression): number {
  switch (expression.type) {
    case "arithmetic":
      return 1 + Math.max(depthOf(expression.left), depthOf(expression.right));
    case "addDays":
      return 1 + Math.max(depthOf(expression.date), depthOf(expression.days));
    case "daysBetween":
      return 1 + Math.max(depthOf(expression.from), depthOf(expression.to));
    default:
      return 1;
  }
}

export function referencedFieldIds(expression: FormulaExpression): string[] {
  const ids = new Set<string>();
  const visit = (node: FormulaExpression) => {
    switch (node.type) {
      case "field":
        ids.add(node.fieldId);
        return;
      case "arithmetic":
        visit(node.left);
        visit(node.right);
        return;
      case "addDays":
        visit(node.date);
        visit(node.days);
        return;
      case "daysBetween":
        visit(node.from);
        visit(node.to);
        return;
      default:
        return;
    }
  };
  visit(expression);
  return [...ids];
}

// --- calculation text ------------------------------------------------------

export type CalculationError =
  | { code: "empty" }
  | { code: "tooLong" }
  | { code: "tooComplex" }
  | { code: "unexpected"; token: string }
  | { code: "unknownField"; name: string }
  | { code: "unclosedField" }
  | { code: "missingParen" }
  | { code: "incomplete" }
  | { code: "badNumber"; token: string };

export type ParseResult =
  | { ok: true; expression: FormulaExpression }
  | { ok: false; error: CalculationError };

type Token =
  | { kind: "number"; value: number; text: string }
  | { kind: "field"; name: string }
  | { kind: "op"; op: ArithmeticOp; text: string }
  | { kind: "open" }
  | { kind: "close" };

class CalculationParseError extends Error {
  constructor(readonly detail: CalculationError) {
    super(detail.code);
  }
}

const OPERATORS: Record<string, ArithmeticOp> = {
  "+": "add",
  "-": "subtract",
  "−": "subtract",
  "*": "multiply",
  "×": "multiply",
  "/": "divide",
  "÷": "divide",
};

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  let index = 0;
  while (index < text.length) {
    const char = text[index] as string;
    if (/\s/.test(char)) {
      index += 1;
      continue;
    }
    if (char === "[") {
      const end = text.indexOf("]", index + 1);
      if (end < 0) throw new CalculationParseError({ code: "unclosedField" });
      tokens.push({ kind: "field", name: text.slice(index + 1, end).trim() });
      index = end + 1;
      continue;
    }
    if (/[0-9.]/.test(char)) {
      const match = /^[0-9]*\.?[0-9]+|^[0-9]+\.?/.exec(text.slice(index));
      const raw = match?.[0] ?? char;
      const value = Number(raw);
      if (
        !Number.isFinite(value) ||
        Math.abs(value) > MAX_FORMULA_CONSTANT ||
        raw === "."
      ) {
        throw new CalculationParseError({ code: "badNumber", token: raw });
      }
      tokens.push({ kind: "number", value, text: raw });
      index += raw.length;
      continue;
    }
    if (char === "(") {
      tokens.push({ kind: "open" });
      index += 1;
      continue;
    }
    if (char === ")") {
      tokens.push({ kind: "close" });
      index += 1;
      continue;
    }
    const op = OPERATORS[char];
    if (op) {
      tokens.push({ kind: "op", op, text: char });
      index += 1;
      continue;
    }
    throw new CalculationParseError({ code: "unexpected", token: char });
  }
  return tokens;
}

function tokenText(token: Token | undefined): string {
  if (!token) return "";
  switch (token.kind) {
    case "number":
      return token.text;
    case "field":
      return `[${token.name}]`;
    case "op":
      return token.text;
    case "open":
      return "(";
    case "close":
      return ")";
  }
}

/**
 * Reads a calculation over number fields into a formula tree: numbers,
 * `[Field name]`, + − × ÷ (or * and /), unary minus and parentheses, with
 * × and ÷ before + and −.
 */
export function parseCalculation(
  text: string,
  numberFields: readonly FieldLike[],
): ParseResult {
  const source = text.trim();
  if (!source) return { ok: false, error: { code: "empty" } };
  if (source.length > MAX_EXPRESSION_LENGTH) {
    return { ok: false, error: { code: "tooLong" } };
  }
  try {
    const tokens = tokenize(source);
    let position = 0;
    const peek = () => tokens[position];
    const next = () => tokens[position++];

    const fieldByName = (name: string) => {
      const wanted = name.toLocaleLowerCase();
      return numberFields.find(
        (field) => field.name.trim().toLocaleLowerCase() === wanted,
      );
    };

    const parseExpression = (depth: number): FormulaExpression => {
      let left = parseTerm(depth);
      for (;;) {
        const token = peek();
        if (token?.kind !== "op" || !["add", "subtract"].includes(token.op)) {
          return left;
        }
        next();
        left = {
          type: "arithmetic",
          op: token.op,
          left,
          right: parseTerm(depth),
        };
      }
    };

    const parseTerm = (depth: number): FormulaExpression => {
      let left = parseFactor(depth);
      for (;;) {
        const token = peek();
        if (
          token?.kind !== "op" ||
          !["multiply", "divide"].includes(token.op)
        ) {
          return left;
        }
        next();
        left = {
          type: "arithmetic",
          op: token.op,
          left,
          right: parseFactor(depth),
        };
      }
    };

    const parseFactor = (depth: number): FormulaExpression => {
      if (depth > MAX_FORMULA_DEPTH * 2) {
        throw new CalculationParseError({ code: "tooComplex" });
      }
      const token = next();
      if (!token) throw new CalculationParseError({ code: "incomplete" });
      if (token.kind === "op" && token.op === "subtract") {
        const operand = parseFactor(depth + 1);
        if (operand.type === "number") {
          return { type: "number", value: -operand.value };
        }
        return {
          type: "arithmetic",
          op: "subtract",
          left: { type: "number", value: 0 },
          right: operand,
        };
      }
      if (token.kind === "number")
        return { type: "number", value: token.value };
      if (token.kind === "field") {
        const field = fieldByName(token.name);
        if (!field) {
          throw new CalculationParseError({
            code: "unknownField",
            name: token.name,
          });
        }
        return { type: "field", fieldId: field.id };
      }
      if (token.kind === "open") {
        const inner = parseExpression(depth + 1);
        if (next()?.kind !== "close") {
          throw new CalculationParseError({ code: "missingParen" });
        }
        return inner;
      }
      throw new CalculationParseError({
        code: "unexpected",
        token: tokenText(token),
      });
    };

    const expression = parseExpression(0);
    if (position < tokens.length) {
      throw new CalculationParseError({
        code: "unexpected",
        token: tokenText(tokens[position]),
      });
    }
    if (
      depthOf(expression) > MAX_FORMULA_DEPTH ||
      countNodes(expression) > MAX_FORMULA_NODES ||
      referencedFieldIds(expression).length > MAX_FORMULA_FIELDS
    ) {
      return { ok: false, error: { code: "tooComplex" } };
    }
    return { ok: true, expression };
  } catch (error) {
    if (error instanceof CalculationParseError) {
      return { ok: false, error: error.detail };
    }
    throw error;
  }
}

const SYMBOLS: Record<ArithmeticOp, string> = {
  add: "+",
  subtract: "-",
  multiply: "*",
  divide: "/",
};
const PRECEDENCE: Record<ArithmeticOp, number> = {
  add: 1,
  subtract: 1,
  multiply: 2,
  divide: 2,
};

/** True when the tree is numbers, fields and arithmetic only. */
export function isCalculation(expression: FormulaExpression): boolean {
  switch (expression.type) {
    case "number":
    case "field":
      return true;
    case "arithmetic":
      return isCalculation(expression.left) && isCalculation(expression.right);
    default:
      return false;
  }
}

/**
 * A calculation tree as text the parser reads back, with only the
 * parentheses it needs. A field no longer in `fields` prints as `[?]`.
 */
export function printCalculation(
  expression: FormulaExpression,
  fields: readonly Pick<FieldLike, "id" | "name">[],
): string {
  const print = (
    node: FormulaExpression,
    parent: number,
    right: boolean,
  ): string => {
    switch (node.type) {
      case "number":
        return String(node.value);
      case "field": {
        const field = fields.find((candidate) => candidate.id === node.fieldId);
        return `[${field?.name ?? "?"}]`;
      }
      case "arithmetic": {
        const own = PRECEDENCE[node.op];
        const text = `${print(node.left, own, false)} ${SYMBOLS[node.op]} ${print(node.right, own, true)}`;
        // Equal precedence on the right keeps its parentheses: a - (b - c).
        const wrap = own < parent || (right && own === parent);
        return wrap ? `(${text})` : text;
      }
      default:
        return "?";
    }
  };
  return print(expression, 0, false);
}

// --- builder modes ---------------------------------------------------------

export type DateSource = `field:${string}` | `task:${TaskDateKey}`;

export function dateSourceOf(expression: FormulaExpression): DateSource | null {
  if (expression.type === "field") return `field:${expression.fieldId}`;
  if (expression.type === "taskDate") return `task:${expression.date}`;
  return null;
}

export function dateSourceExpression(source: DateSource): FormulaExpression {
  if (source.startsWith("task:")) {
    return { type: "taskDate", date: source.slice(5) as TaskDateKey };
  }
  return { type: "field", fieldId: source.slice(6) };
}

export type FormulaDraft =
  | {
      mode: "addDays";
      date: DateSource | null;
      days: string;
      unit: DayUnit;
    }
  | {
      mode: "daysBetween";
      from: DateSource | null;
      to: DateSource | null;
      unit: DayUnit;
    }
  | { mode: "calculation"; text: string };

export type FormulaMode = FormulaDraft["mode"];

export function emptyDraft(mode: FormulaMode): FormulaDraft {
  switch (mode) {
    case "addDays":
      return { mode, date: null, days: "", unit: "days" };
    case "daysBetween":
      return { mode, from: null, to: null, unit: "days" };
    case "calculation":
      return { mode, text: "" };
  }
}

/** The builder's draft of a saved formula; null when no mode can show it. */
export function draftOf(
  expression: FormulaExpression,
  fields: readonly FieldLike[],
): FormulaDraft | null {
  if (expression.type === "addDays") {
    const date = dateSourceOf(expression.date);
    if (date && expression.days.type === "number") {
      return {
        mode: "addDays",
        date,
        days: String(expression.days.value),
        unit: expression.unit,
      };
    }
    return null;
  }
  if (expression.type === "daysBetween") {
    const from = dateSourceOf(expression.from);
    const to = dateSourceOf(expression.to);
    return from && to
      ? { mode: "daysBetween", from, to, unit: expression.unit }
      : null;
  }
  if (isCalculation(expression)) {
    return { mode: "calculation", text: printCalculation(expression, fields) };
  }
  return null;
}

const MAX_DAYS = 36_500;
const DAYS = /^-?\d{1,5}$/;

/** The days of an "add days" draft as a number, or null when invalid. */
export function draftDays(text: string): number | null {
  const trimmed = text.trim();
  if (!DAYS.test(trimmed)) return null;
  const value = Number(trimmed);
  return Math.abs(value) <= MAX_DAYS ? value : null;
}

/** The tree a draft saves as, or the reason it can't save yet. */
export function expressionOfDraft(
  draft: FormulaDraft,
  numberFields: readonly FieldLike[],
): ParseResult {
  switch (draft.mode) {
    case "addDays": {
      const days = draftDays(draft.days);
      if (!draft.date || days === null) {
        return { ok: false, error: { code: "incomplete" } };
      }
      return {
        ok: true,
        expression: {
          type: "addDays",
          date: dateSourceExpression(draft.date),
          days: { type: "number", value: days },
          unit: draft.unit,
        },
      };
    }
    case "daysBetween":
      if (!draft.from || !draft.to) {
        return { ok: false, error: { code: "incomplete" } };
      }
      return {
        ok: true,
        expression: {
          type: "daysBetween",
          from: dateSourceExpression(draft.from),
          to: dateSourceExpression(draft.to),
          unit: draft.unit,
        },
      };
    case "calculation":
      return parseCalculation(draft.text, numberFields);
  }
}

/** Fields a formula may read: never another formula (no chains). */
export function formulaInputs<T extends FieldLike>(
  fields: readonly T[],
): { numbers: T[]; dates: T[] } {
  return {
    numbers: fields.filter((field) => field.type === "number"),
    dates: fields.filter(
      (field) => field.type === "date" || field.type === "datetime",
    ),
  };
}

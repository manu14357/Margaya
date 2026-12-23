// Formula fields: a small JSON expression tree, checked on save and computed
// by walking it. Nothing is ever evaluated as code. A formula reads number,
// date and date-time fields of its own project and the task's own dates; it
// never reads another formula, so formulas can't form chains or cycles.

export const TASK_DATES = [
  "startDate",
  "dueDate",
  "createdAt",
  "completedAt",
] as const;
export type TaskDate = (typeof TASK_DATES)[number];

export const ARITHMETIC_OPS = [
  "add",
  "subtract",
  "multiply",
  "divide",
] as const;
export type ArithmeticOp = (typeof ARITHMETIC_OPS)[number];

export const DAY_UNITS = ["days", "businessDays"] as const;
export type DayUnit = (typeof DAY_UNITS)[number];

export type FormulaExpression =
  | { type: "number"; value: number }
  | { type: "field"; fieldId: string }
  | { type: "taskDate"; date: TaskDate }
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

export const MAX_FORMULA_DEPTH = 8;
export const MAX_FORMULA_NODES = 40;
export const MAX_FORMULA_FIELDS = 10;
export const MAX_FORMULA_CONSTANT = 1e12;
/** Calendar days a date may move: about a hundred years either way. */
export const MAX_DAY_SHIFT = 36_500;
/** Working days a date may move: about ten years either way. */
export const MAX_BUSINESS_DAY_SHIFT = 2_600;

/** A field a formula may read, by id. */
export type FormulaInputField = { type: string };

export class FormulaError extends Error {}

function fail(message: string): never {
  throw new FormulaError(message);
}

type CheckState = {
  nodes: number;
  fields: Set<string>;
  lookup: (fieldId: string) => FormulaInputField | undefined;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function checkKeys(node: Record<string, unknown>, allowed: string[]) {
  for (const key of Object.keys(node)) {
    if (!allowed.includes(key)) fail(`Unknown formula property "${key}"`);
  }
}

function checkUnit(value: unknown): DayUnit {
  if (value === undefined) return "days";
  if (!(DAY_UNITS as readonly unknown[]).includes(value)) {
    fail('A day unit must be "days" or "businessDays"');
  }
  return value as DayUnit;
}

function checkNode(
  raw: unknown,
  expected: FormulaResult,
  depth: number,
  state: CheckState,
): FormulaExpression {
  if (depth > MAX_FORMULA_DEPTH) {
    fail(`A formula can nest at most ${MAX_FORMULA_DEPTH} levels`);
  }
  state.nodes += 1;
  if (state.nodes > MAX_FORMULA_NODES) {
    fail(`A formula can have at most ${MAX_FORMULA_NODES} parts`);
  }
  if (!isRecord(raw) || typeof raw.type !== "string") {
    fail("Each part of a formula needs a type");
  }
  const wantNumber = () => {
    if (expected !== "number") fail("A date is needed here, not a number");
  };
  const wantDate = () => {
    if (expected !== "date") fail("A number is needed here, not a date");
  };

  switch (raw.type) {
    case "number": {
      checkKeys(raw, ["type", "value"]);
      wantNumber();
      const value = raw.value;
      if (
        typeof value !== "number" ||
        !Number.isFinite(value) ||
        Math.abs(value) > MAX_FORMULA_CONSTANT
      ) {
        fail("A number in a formula must be between -1e12 and 1e12");
      }
      return { type: "number", value };
    }
    case "field": {
      checkKeys(raw, ["type", "fieldId"]);
      const fieldId = raw.fieldId;
      if (typeof fieldId !== "string" || !fieldId || fieldId.length > 64) {
        fail("A field reference needs a field id");
      }
      const field = state.lookup(fieldId);
      if (!field) fail("A formula can only use fields of its own project");
      if (field.type === "formula") {
        fail("A formula can't use another formula field");
      }
      if (expected === "number" && field.type !== "number") {
        fail("Only number fields can be used where a number is needed");
      }
      if (
        expected === "date" &&
        field.type !== "date" &&
        field.type !== "datetime"
      ) {
        fail("Only date fields can be used where a date is needed");
      }
      state.fields.add(fieldId);
      if (state.fields.size > MAX_FORMULA_FIELDS) {
        fail(`A formula can use at most ${MAX_FORMULA_FIELDS} fields`);
      }
      return { type: "field", fieldId };
    }
    case "taskDate": {
      checkKeys(raw, ["type", "date"]);
      wantDate();
      if (!(TASK_DATES as readonly unknown[]).includes(raw.date)) {
        fail(`A task date must be one of: ${TASK_DATES.join(", ")}`);
      }
      return { type: "taskDate", date: raw.date as TaskDate };
    }
    case "arithmetic": {
      checkKeys(raw, ["type", "op", "left", "right"]);
      wantNumber();
      if (!(ARITHMETIC_OPS as readonly unknown[]).includes(raw.op)) {
        fail(`An operation must be one of: ${ARITHMETIC_OPS.join(", ")}`);
      }
      return {
        type: "arithmetic",
        op: raw.op as ArithmeticOp,
        left: checkNode(raw.left, "number", depth + 1, state),
        right: checkNode(raw.right, "number", depth + 1, state),
      };
    }
    case "addDays": {
      checkKeys(raw, ["type", "date", "days", "unit"]);
      wantDate();
      return {
        type: "addDays",
        date: checkNode(raw.date, "date", depth + 1, state),
        days: checkNode(raw.days, "number", depth + 1, state),
        unit: checkUnit(raw.unit),
      };
    }
    case "daysBetween": {
      checkKeys(raw, ["type", "from", "to", "unit"]);
      wantNumber();
      return {
        type: "daysBetween",
        from: checkNode(raw.from, "date", depth + 1, state),
        to: checkNode(raw.to, "date", depth + 1, state),
        unit: checkUnit(raw.unit),
      };
    }
    default:
      fail(`Unknown formula part "${String(raw.type).slice(0, 32)}"`);
  }
}

/** What an expression yields, without checking it (used on checked trees). */
function resultOf(
  raw: Record<string, unknown>,
  lookup: CheckState["lookup"],
): FormulaResult {
  switch (raw.type) {
    case "taskDate":
    case "addDays":
      return "date";
    case "field": {
      const type =
        typeof raw.fieldId === "string" ? lookup(raw.fieldId)?.type : undefined;
      return type === "date" || type === "datetime" ? "date" : "number";
    }
    default:
      return "number";
  }
}

/**
 * The formula a client sent, checked against the project's fields. Accepts
 * `{ expression }` or `{ result, expression }`; the result is always derived.
 * Throws FormulaError with a message fit for a 400.
 */
export function parseFormulaDefinition(
  input: unknown,
  lookup: (fieldId: string) => FormulaInputField | undefined,
): { definition: FormulaDefinition; fieldIds: string[] } {
  if (!isRecord(input)) fail("A formula needs an expression");
  checkKeys(input, ["result", "expression"]);
  // A bound on the raw size stops huge payloads before the walk.
  let size = 0;
  try {
    size = JSON.stringify(input).length;
  } catch {
    fail("A formula must be plain JSON");
  }
  if (size > 8_000) fail("This formula is too long");
  const root = input.expression;
  if (!isRecord(root)) fail("A formula needs an expression");
  const result = resultOf(root, lookup);
  if (
    input.result !== undefined &&
    input.result !== "number" &&
    input.result !== "date"
  ) {
    fail('A formula result must be "number" or "date"');
  }
  const state: CheckState = { nodes: 0, fields: new Set(), lookup };
  const expression = checkNode(root, result, 1, state);
  return { definition: { result, expression }, fieldIds: [...state.fields] };
}

/** The field ids a stored formula reads; [] for anything unreadable. */
export function formulaFieldIds(definition: unknown): string[] {
  const ids = new Set<string>();
  const visit = (node: unknown, depth: number) => {
    if (!isRecord(node) || depth > MAX_FORMULA_DEPTH + 1) return;
    if (node.type === "field" && typeof node.fieldId === "string") {
      ids.add(node.fieldId);
    }
    for (const key of ["left", "right", "date", "days", "from", "to"]) {
      if (key in node) visit(node[key], depth + 1);
    }
  };
  if (isRecord(definition)) visit(definition.expression, 1);
  return [...ids];
}

/** True when a stored formula reads any of the task's own dates. */
export function formulaTaskDates(definition: unknown): Set<TaskDate> {
  const dates = new Set<TaskDate>();
  const visit = (node: unknown, depth: number) => {
    if (!isRecord(node) || depth > MAX_FORMULA_DEPTH + 1) return;
    if (node.type === "taskDate") dates.add(node.date as TaskDate);
    for (const key of ["left", "right", "date", "days", "from", "to"]) {
      if (key in node) visit(node[key], depth + 1);
    }
  };
  if (isRecord(definition)) visit(definition.expression, 1);
  return dates;
}

/** True when a stored formula counts working days. */
export function formulaUsesBusinessDays(definition: unknown): boolean {
  return JSON.stringify(definition ?? null).includes('"businessDays"');
}

/** Same tree with field ids mapped (copying a project's fields). */
export function remapFormulaFields(
  definition: unknown,
  fieldMap: ReadonlyMap<string, string>,
): FormulaDefinition | null {
  if (!isRecord(definition) || !isRecord(definition.expression)) return null;
  let missing = false;
  const visit = (node: unknown): unknown => {
    if (!isRecord(node)) return node;
    if (node.type === "field") {
      const next = fieldMap.get(node.fieldId as string);
      if (!next) missing = true;
      return { ...node, fieldId: next ?? node.fieldId };
    }
    const copy: Record<string, unknown> = { ...node };
    for (const key of ["left", "right", "date", "days", "from", "to"]) {
      if (key in copy) copy[key] = visit(copy[key]);
    }
    return copy;
  };
  const expression = visit(definition.expression);
  if (missing) return null;
  return {
    result: definition.result === "date" ? "date" : "number",
    expression: expression as FormulaExpression,
  };
}

// --- evaluation -------------------------------------------------------------

/** Working week (0 Sunday to 6 Saturday) and holidays ("YYYY-MM-DD"). */
export type FormulaCalendar = {
  workingDays: readonly number[];
  holidays: readonly string[];
};

export type FormulaInputs = {
  /** Stored values of the fields the formula reads, by field id. */
  fields: ReadonlyMap<string, { type: string; value: string | null }>;
  taskDates: Partial<Record<TaskDate, Date | null>>;
  /** IANA zone task timestamps are read in (the workspace's). */
  timeZone: string;
  calendar: FormulaCalendar;
};

const DAY_MS = 86_400_000;
const DAY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Days since 1970-01-01 of a "YYYY-MM-DD" day; null when not a real day. */
export function dayNumber(day: string): number | null {
  const match = DAY_PATTERN.exec(day);
  if (!match) return null;
  const date = new Date(0);
  date.setUTCFullYear(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (
    date.getUTCFullYear() !== Number(match[1]) ||
    date.getUTCMonth() !== Number(match[2]) - 1 ||
    date.getUTCDate() !== Number(match[3])
  ) {
    return null;
  }
  return Math.round(date.getTime() / DAY_MS);
}

export function dayString(dayNum: number): string | null {
  const date = new Date(dayNum * DAY_MS);
  const year = date.getUTCFullYear();
  if (!Number.isFinite(year) || year < 1 || year > 9999) return null;
  return `${String(year).padStart(4, "0")}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

const zoneFormatters = new Map<string, Intl.DateTimeFormat>();

/** The calendar day of an instant in a time zone. */
function zonedDayNumber(instant: Date, timeZone: string): number | null {
  if (Number.isNaN(instant.getTime())) return null;
  let formatter = zoneFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    zoneFormatters.set(timeZone, formatter);
  }
  const parts = formatter.formatToParts(instant);
  const part = (type: string) => parts.find((p) => p.type === type)?.value;
  return dayNumber(`${part("year")}-${part("month")}-${part("day")}`);
}

/** Weekday (0 Sunday) of a day number; 1970-01-01 was a Thursday. */
function weekdayOf(dayNum: number): number {
  return (((dayNum + 4) % 7) + 7) % 7;
}

type CalendarIndex = {
  working: boolean[];
  perWeek: number;
  holidays: number[];
};
const calendarIndexes = new WeakMap<FormulaCalendar, CalendarIndex>();

function indexCalendar(calendar: FormulaCalendar): CalendarIndex {
  let index = calendarIndexes.get(calendar);
  if (!index) {
    const working = Array.from({ length: 7 }, (_, day) =>
      calendar.workingDays.includes(day),
    );
    const holidays = [
      ...new Set(
        calendar.holidays
          .map(dayNumber)
          .filter((day): day is number => day !== null)
          .filter((day) => working[weekdayOf(day)]),
      ),
    ].sort((a, b) => a - b);
    index = {
      working,
      perWeek: working.filter(Boolean).length,
      holidays,
    };
    calendarIndexes.set(calendar, index);
  }
  return index;
}

function isWorking(dayNum: number, index: CalendarIndex): boolean {
  if (!index.working[weekdayOf(dayNum)]) return false;
  return !binaryHas(index.holidays, dayNum);
}

function binaryHas(sorted: readonly number[], value: number): boolean {
  let low = 0;
  let high = sorted.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    const item = sorted[mid] as number;
    if (item === value) return true;
    if (item < value) low = mid + 1;
    else high = mid - 1;
  }
  return false;
}

/** Holidays on working weekdays in (from, to]. */
function holidaysIn(sorted: readonly number[], from: number, to: number) {
  let count = 0;
  for (const day of sorted) {
    if (day > to) break;
    if (day > from) count += 1;
  }
  return count;
}

/** Working days in (from, to], negative when to < from. */
export function businessDaysBetween(
  from: number,
  to: number,
  calendar: FormulaCalendar,
): number {
  if (from === to) return 0;
  if (to < from) return -businessDaysBetween(to, from, calendar);
  const index = indexCalendar(calendar);
  const span = to - from;
  const weeks = Math.floor(span / 7);
  let count = weeks * index.perWeek;
  for (let day = from + weeks * 7 + 1; day <= to; day++) {
    if (index.working[weekdayOf(day)]) count += 1;
  }
  return count - holidaysIn(index.holidays, from, to);
}

/**
 * The day `days` working days after `from` (before, when negative); `from`
 * itself is never counted. Null when the calendar has no working day.
 */
export function addBusinessDays(
  from: number,
  days: number,
  calendar: FormulaCalendar,
): number | null {
  if (days === 0) return from;
  const index = indexCalendar(calendar);
  if (index.perWeek === 0) return null;
  const step = days > 0 ? 1 : -1;
  let remaining = Math.abs(days);
  let day = from;
  // Whole weeks first: each holds `perWeek` working days, less the holidays
  // inside it. The days crossed are (day, target] forward, [target, day)
  // back.
  for (let jumps = 0; jumps < 64 && remaining > index.perWeek * 2; jumps++) {
    const weeks = Math.floor(remaining / index.perWeek) - 1;
    const target = day + step * weeks * 7;
    const holidays =
      step > 0
        ? holidaysIn(index.holidays, day, target)
        : holidaysIn(index.holidays, target - 1, day - 1);
    const crossed = weeks * index.perWeek - holidays;
    if (crossed <= 0) break;
    day = target;
    remaining -= crossed;
  }
  // The rest, a day at a time (bounded).
  let guard = 0;
  while (remaining > 0) {
    day += step;
    if (isWorking(day, index)) remaining -= 1;
    guard += 1;
    if (guard > MAX_DAY_SHIFT * 2) return null;
  }
  return day;
}

type Value = number | null;

/** A finite number from stored text, or null. */
function readNumber(value: string | null | undefined): Value {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

function readDay(
  field: { type: string; value: string | null } | undefined,
  timeZone: string,
): Value {
  const value = field?.value?.trim();
  if (!value) return null;
  if (field?.type === "datetime" || value.length > 10) {
    const time = Date.parse(value);
    return Number.isNaN(time) ? null : zonedDayNumber(new Date(time), timeZone);
  }
  return dayNumber(value);
}

function evaluateNode(node: FormulaExpression, inputs: FormulaInputs): Value {
  switch (node.type) {
    case "number":
      return node.value;
    case "field": {
      const field = inputs.fields.get(node.fieldId);
      if (!field) return null;
      return field.type === "number"
        ? readNumber(field.value)
        : readDay(field, inputs.timeZone);
    }
    case "taskDate": {
      const instant = inputs.taskDates[node.date];
      return instant ? zonedDayNumber(instant, inputs.timeZone) : null;
    }
    case "arithmetic": {
      const left = evaluateNode(node.left, inputs);
      const right = evaluateNode(node.right, inputs);
      if (left === null || right === null) return null;
      let result: number;
      switch (node.op) {
        case "add":
          result = left + right;
          break;
        case "subtract":
          result = left - right;
          break;
        case "multiply":
          result = left * right;
          break;
        case "divide":
          if (right === 0) return null;
          result = left / right;
          break;
      }
      return Number.isFinite(result) ? result : null;
    }
    case "addDays": {
      const date = evaluateNode(node.date, inputs);
      const rawDays = evaluateNode(node.days, inputs);
      if (date === null || rawDays === null) return null;
      const days = Math.trunc(rawDays);
      if (node.unit === "businessDays") {
        if (Math.abs(days) > MAX_BUSINESS_DAY_SHIFT) return null;
        return addBusinessDays(date, days, inputs.calendar);
      }
      if (Math.abs(days) > MAX_DAY_SHIFT) return null;
      return date + days;
    }
    case "daysBetween": {
      const from = evaluateNode(node.from, inputs);
      const to = evaluateNode(node.to, inputs);
      if (from === null || to === null) return null;
      return node.unit === "businessDays"
        ? businessDaysBetween(from, to, inputs.calendar)
        : to - from;
    }
  }
}

/** A number as stored: at most 12 significant digits, no "-0". */
export function formatFormulaNumber(value: number): string {
  const rounded = Number(value.toPrecision(12));
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

/**
 * The formula's value for one task as stored text: a number, a "YYYY-MM-DD"
 * day, or "" when an input is missing, a division is by zero or a date
 * leaves the supported range.
 */
export function evaluateFormula(
  definition: FormulaDefinition,
  inputs: FormulaInputs,
): string {
  const value = evaluateNode(definition.expression, inputs);
  if (value === null || !Number.isFinite(value)) return "";
  if (definition.result === "date") return dayString(value) ?? "";
  return formatFormulaNumber(value);
}

/**
 * A template's formula expression, which names fields by template key
 * (`{ "type": "field", "fieldKey": "quantity" }`), with those keys turned
 * into field ids by `idOf`. Null when a key is unknown.
 */
export function formulaFromFieldKeys(
  expression: unknown,
  idOf: (fieldKey: string) => string | undefined,
): Record<string, unknown> | null {
  let missing = false;
  const visit = (node: unknown, depth: number): unknown => {
    if (!isRecord(node) || depth > MAX_FORMULA_DEPTH + 1) return node;
    if (node.type === "field") {
      const id =
        typeof node.fieldKey === "string" ? idOf(node.fieldKey) : undefined;
      if (!id) missing = true;
      return { type: "field", fieldId: id ?? "" };
    }
    const copy: Record<string, unknown> = { ...node };
    for (const key of ["left", "right", "date", "days", "from", "to"]) {
      if (key in copy) copy[key] = visit(copy[key], depth + 1);
    }
    return copy;
  };
  const result = visit(expression, 1);
  return missing || !isRecord(result) ? null : result;
}

// --- rule expressions --------------------------------------------------------
//
// The same idea for rules over named answers (the configurator): a short
// text such as `length / 1000 * 2` or `material = "steel" and length > 500`
// is read by a small parser into a JSON tree, checked against the answers'
// types and computed by walking it. Nothing is evaluated as code. Values are
// numbers, yes/no and text (a choice); a missing answer makes the result
// missing, which a condition reads as "no".

export type RuleValueType = "number" | "boolean" | "text";

export const RULE_COMPARE_OPS = ["eq", "ne", "lt", "lte", "gt", "gte"] as const;
export type RuleCompareOp = (typeof RULE_COMPARE_OPS)[number];
export const RULE_FUNCTIONS = ["min", "max", "round", "ceil", "floor"] as const;
export type RuleFunction = (typeof RULE_FUNCTIONS)[number];

export type RuleExpression =
  | { type: "number"; value: number }
  | { type: "text"; value: string }
  | { type: "boolean"; value: boolean }
  | { type: "param"; key: string }
  | {
      type: "arithmetic";
      op: ArithmeticOp;
      left: RuleExpression;
      right: RuleExpression;
    }
  | { type: "negate"; value: RuleExpression }
  | {
      type: "compare";
      op: RuleCompareOp;
      left: RuleExpression;
      right: RuleExpression;
    }
  | { type: "and" | "or"; left: RuleExpression; right: RuleExpression }
  | { type: "not"; value: RuleExpression }
  | {
      type: "if";
      cond: RuleExpression;
      then: RuleExpression;
      else: RuleExpression;
    }
  | { type: "call"; fn: RuleFunction; args: RuleExpression[] };

export const MAX_RULE_TEXT = 500;
const MAX_RULE_TEXT_VALUE = 200;

type RuleToken =
  | { kind: "number"; value: number; at: number }
  | { kind: "text"; value: string; at: number }
  | { kind: "name"; value: string; at: number }
  | { kind: "symbol"; value: string; at: number };

const RULE_SYMBOLS = [
  "<=",
  ">=",
  "!=",
  "<>",
  "==",
  "&&",
  "||",
  "+",
  "-",
  "*",
  "/",
  "(",
  ")",
  ",",
  "<",
  ">",
  "=",
  "!",
];

function tokenizeRule(source: string): RuleToken[] {
  const tokens: RuleToken[] = [];
  let at = 0;
  while (at < source.length) {
    const char = source[at] as string;
    if (/\s/.test(char)) {
      at += 1;
      continue;
    }
    if (/[0-9.]/.test(char)) {
      const match = /^(\d+(\.\d+)?|\.\d+)/.exec(source.slice(at));
      if (!match) fail(`A number is not written right at ${at + 1}`);
      tokens.push({ kind: "number", value: Number(match[0]), at });
      at += match[0].length;
      continue;
    }
    if (char === '"' || char === "'") {
      const end = source.indexOf(char, at + 1);
      if (end < 0) fail(`A text that starts at ${at + 1} is not closed`);
      const value = source.slice(at + 1, end);
      if (value.length > MAX_RULE_TEXT_VALUE) fail("A text is too long");
      tokens.push({ kind: "text", value, at });
      at = end + 1;
      continue;
    }
    if (/[A-Za-z_]/.test(char)) {
      const match = /^[A-Za-z_][A-Za-z0-9_]*/.exec(source.slice(at));
      const word = (match?.[0] ?? char) as string;
      tokens.push({ kind: "name", value: word, at });
      at += word.length;
      continue;
    }
    const symbol = RULE_SYMBOLS.find((entry) => source.startsWith(entry, at));
    if (!symbol) fail(`"${char}" can't be used at ${at + 1}`);
    tokens.push({ kind: "symbol", value: symbol, at });
    at += symbol.length;
  }
  return tokens;
}

const COMPARE_SYMBOLS: Record<string, RuleCompareOp> = {
  "=": "eq",
  "==": "eq",
  "!=": "ne",
  "<>": "ne",
  "<": "lt",
  "<=": "lte",
  ">": "gt",
  ">=": "gte",
};

/**
 * Reads a rule written as text into its tree, without checking names or
 * types. Throws FormulaError with a message fit for a 400.
 */
export function parseRuleText(source: string): RuleExpression {
  const text = source.trim();
  if (!text) fail("Write an expression");
  if (text.length > MAX_RULE_TEXT) {
    fail(`An expression has at most ${MAX_RULE_TEXT} characters`);
  }
  const tokens = tokenizeRule(text);
  let index = 0;
  let nodes = 0;
  const peek = () => tokens[index];
  const isSymbol = (value: string) => {
    const token = peek();
    return token?.kind === "symbol" && token.value === value;
  };
  const isWord = (value: string) => {
    const token = peek();
    return token?.kind === "name" && token.value.toLowerCase() === value;
  };
  const count = <T>(node: T): T => {
    nodes += 1;
    if (nodes > MAX_FORMULA_NODES * 2) fail("This expression is too long");
    return node;
  };
  const expect = (value: string) => {
    if (!isSymbol(value)) {
      const token = peek();
      fail(
        token
          ? `"${value}" is missing at ${token.at + 1}`
          : `"${value}" is missing at the end`,
      );
    }
    index += 1;
  };

  const orExpr = (depth: number): RuleExpression => {
    if (depth > MAX_FORMULA_DEPTH * 2) fail("This expression nests too deep");
    let left = andExpr(depth);
    while (isWord("or") || isSymbol("||")) {
      index += 1;
      left = count({ type: "or", left, right: andExpr(depth) });
    }
    return left;
  };
  const andExpr = (depth: number): RuleExpression => {
    let left = notExpr(depth);
    while (isWord("and") || isSymbol("&&")) {
      index += 1;
      left = count({ type: "and", left, right: notExpr(depth) });
    }
    return left;
  };
  const notExpr = (depth: number): RuleExpression => {
    if (isWord("not") || isSymbol("!")) {
      index += 1;
      return count({ type: "not", value: notExpr(depth + 1) });
    }
    return compareExpr(depth);
  };
  const compareExpr = (depth: number): RuleExpression => {
    const left = addExpr(depth);
    const token = peek();
    if (token?.kind === "symbol" && COMPARE_SYMBOLS[token.value]) {
      index += 1;
      return count({
        type: "compare",
        op: COMPARE_SYMBOLS[token.value] as RuleCompareOp,
        left,
        right: addExpr(depth),
      });
    }
    return left;
  };
  const addExpr = (depth: number): RuleExpression => {
    let left = mulExpr(depth);
    while (isSymbol("+") || isSymbol("-")) {
      const op = (peek() as RuleToken).value === "+" ? "add" : "subtract";
      index += 1;
      left = count({ type: "arithmetic", op, left, right: mulExpr(depth) });
    }
    return left;
  };
  const mulExpr = (depth: number): RuleExpression => {
    let left = unary(depth);
    while (isSymbol("*") || isSymbol("/")) {
      const op = (peek() as RuleToken).value === "*" ? "multiply" : "divide";
      index += 1;
      left = count({ type: "arithmetic", op, left, right: unary(depth) });
    }
    return left;
  };
  const unary = (depth: number): RuleExpression => {
    if (isSymbol("-")) {
      index += 1;
      return count({ type: "negate", value: unary(depth + 1) });
    }
    return primary(depth);
  };
  const primary = (depth: number): RuleExpression => {
    const token = peek();
    if (!token) fail("The expression ends too early");
    index += 1;
    if (token.kind === "number") {
      return count({ type: "number", value: token.value });
    }
    if (token.kind === "text")
      return count({ type: "text", value: token.value });
    if (token.kind === "symbol") {
      if (token.value === "(") {
        const inner = orExpr(depth + 1);
        expect(")");
        return inner;
      }
      fail(`"${token.value}" can't be used at ${token.at + 1}`);
    }
    const word = token.value.toLowerCase();
    if (word === "true" || word === "yes") {
      return count({ type: "boolean", value: true });
    }
    if (word === "false" || word === "no") {
      return count({ type: "boolean", value: false });
    }
    if (isSymbol("(")) {
      index += 1;
      const args: RuleExpression[] = [];
      if (!isSymbol(")")) {
        args.push(orExpr(depth + 1));
        while (isSymbol(",")) {
          index += 1;
          args.push(orExpr(depth + 1));
        }
      }
      expect(")");
      if (word === "if") {
        if (args.length !== 3) fail("if needs three parts: if(test, yes, no)");
        const [cond, then, otherwise] = args as [
          RuleExpression,
          RuleExpression,
          RuleExpression,
        ];
        return count({ type: "if", cond, then, else: otherwise });
      }
      if (!(RULE_FUNCTIONS as readonly string[]).includes(word)) {
        fail(`"${token.value}" is not a function`);
      }
      return count({ type: "call", fn: word as RuleFunction, args });
    }
    return count({ type: "param", key: word });
  };

  const tree = orExpr(1);
  const rest = peek();
  if (rest) fail(`Unexpected "${String(rest.value)}" at ${rest.at + 1}`);
  return tree;
}

/**
 * Checks a rule tree against the answers it may read and returns its type.
 * `want` asks for a type; a number where yes/no is wanted is refused.
 */
export function checkRuleExpression(
  tree: unknown,
  types: (key: string) => RuleValueType | undefined,
  want?: RuleValueType,
): RuleValueType {
  const typeOf = (node: unknown, depth: number): RuleValueType => {
    if (depth > MAX_FORMULA_DEPTH * 3) fail("This expression nests too deep");
    if (!isRecord(node) || typeof node.type !== "string") {
      fail("Each part of an expression needs a type");
    }
    const sub = (key: string) => typeOf(node[key], depth + 1);
    const needs = (key: string, type: RuleValueType, what: string) => {
      if (sub(key) !== type) fail(what);
    };
    switch (node.type) {
      case "number":
        if (typeof node.value !== "number" || !Number.isFinite(node.value)) {
          fail("A number is not right");
        }
        if (Math.abs(node.value) > MAX_FORMULA_CONSTANT) {
          fail("A number in an expression must be between -1e12 and 1e12");
        }
        return "number";
      case "text":
        if (typeof node.value !== "string") fail("A text is not right");
        return "text";
      case "boolean":
        if (typeof node.value !== "boolean") fail("A yes or no is not right");
        return "boolean";
      case "param": {
        const key = typeof node.key === "string" ? node.key : "";
        const type = types(key);
        if (!type) fail(`There is no question "${key.slice(0, 40)}"`);
        return type;
      }
      case "arithmetic":
        if (!(ARITHMETIC_OPS as readonly unknown[]).includes(node.op)) {
          fail("An arithmetic step is not right");
        }
        needs("left", "number", "Only numbers can be added or multiplied");
        needs("right", "number", "Only numbers can be added or multiplied");
        return "number";
      case "negate":
        needs("value", "number", "Only a number can be negative");
        return "number";
      case "compare": {
        if (!(RULE_COMPARE_OPS as readonly unknown[]).includes(node.op)) {
          fail("A comparison is not right");
        }
        const left = sub("left");
        const right = sub("right");
        if (left !== right) {
          fail("Both sides of a comparison must be the same kind of value");
        }
        if (left !== "number" && node.op !== "eq" && node.op !== "ne") {
          fail("Only numbers can be smaller or larger");
        }
        return "boolean";
      }
      case "and":
      case "or":
        needs("left", "boolean", "and and or join yes or no tests");
        needs("right", "boolean", "and and or join yes or no tests");
        return "boolean";
      case "not":
        needs("value", "boolean", "not turns a yes or no test around");
        return "boolean";
      case "if": {
        needs("cond", "boolean", "The test of if must be yes or no");
        const then = sub("then");
        if (sub("else") !== then) {
          fail("Both answers of if must be the same kind of value");
        }
        return then;
      }
      case "call": {
        const args = Array.isArray(node.args) ? node.args : [];
        const arity = node.fn === "min" || node.fn === "max" ? 2 : 1;
        if (!(RULE_FUNCTIONS as readonly unknown[]).includes(node.fn)) {
          fail("Unknown function");
        }
        if (args.length !== arity) {
          fail(
            `${String(node.fn)} takes ${arity === 2 ? "two numbers" : "one number"}`,
          );
        }
        for (const arg of args) {
          if (typeOf(arg, depth + 1) !== "number") {
            fail(`${String(node.fn)} works on numbers`);
          }
        }
        return "number";
      }
      default:
        fail("Unknown expression part");
    }
  };
  const type = typeOf(tree, 1);
  if (want && type !== want) {
    fail(
      want === "boolean"
        ? "This must be a yes or no test"
        : want === "number"
          ? "This must give a number"
          : "This must give a text",
    );
  }
  return type;
}

export type RuleValue = number | boolean | string | null;

/** Computes a checked rule tree; null when an answer it reads is missing. */
export function evaluateRule(
  tree: RuleExpression,
  answers: Readonly<Record<string, RuleValue | undefined>>,
): RuleValue {
  const walk = (node: RuleExpression): RuleValue => {
    switch (node.type) {
      case "number":
      case "text":
      case "boolean":
        return node.value;
      case "param":
        return answers[node.key] ?? null;
      case "negate": {
        const value = walk(node.value);
        return typeof value === "number" ? -value : null;
      }
      case "arithmetic": {
        const left = walk(node.left);
        const right = walk(node.right);
        if (typeof left !== "number" || typeof right !== "number") return null;
        let result: number;
        switch (node.op) {
          case "add":
            result = left + right;
            break;
          case "subtract":
            result = left - right;
            break;
          case "multiply":
            result = left * right;
            break;
          case "divide":
            if (right === 0) return null;
            result = left / right;
            break;
        }
        return Number.isFinite(result) ? result : null;
      }
      case "compare": {
        const left = walk(node.left);
        const right = walk(node.right);
        if (left === null || right === null) return null;
        const a = comparable(left);
        const b = comparable(right);
        switch (node.op) {
          case "eq":
            return a === b;
          case "ne":
            return a !== b;
          case "lt":
            return a < b;
          case "lte":
            return a <= b;
          case "gt":
            return a > b;
          case "gte":
            return a >= b;
        }
        return null;
      }
      case "and": {
        // A known "no" decides, even with the other side missing.
        const left = walk(node.left);
        if (left === false) return false;
        const right = walk(node.right);
        if (right === false) return false;
        return left === true && right === true ? true : null;
      }
      case "or": {
        const left = walk(node.left);
        if (left === true) return true;
        const right = walk(node.right);
        if (right === true) return true;
        return left === false && right === false ? false : null;
      }
      case "not": {
        const value = walk(node.value);
        return typeof value === "boolean" ? !value : null;
      }
      case "if": {
        const cond = walk(node.cond);
        if (cond === null) return null;
        return walk(cond === true ? node.then : node.else);
      }
      case "call": {
        const values = node.args.map(walk);
        if (values.some((value) => typeof value !== "number")) return null;
        const [a, b] = values as number[];
        switch (node.fn) {
          case "min":
            return Math.min(a as number, b as number);
          case "max":
            return Math.max(a as number, b as number);
          case "round":
            return Math.round(withoutNoise(a as number));
          case "ceil":
            return Math.ceil(withoutNoise(a as number));
          case "floor":
            return Math.floor(withoutNoise(a as number));
        }
        return null;
      }
    }
  };
  return walk(tree);
}

/**
 * The number without what binary arithmetic adds to it, at 9 decimals:
 * 0.07 * 100 is 7.000000000000001, and rounding that up would give 8.
 */
function withoutNoise(value: number): number {
  return Number(Number(value.toPrecision(15)).toFixed(9));
}

/** Text compares case by case, numbers without their noise. */
function comparable<Value extends number | boolean | string>(value: Value) {
  if (typeof value === "string") return value.toLowerCase();
  return typeof value === "number" ? withoutNoise(value) : value;
}

/** The answer keys a rule tree reads. */
export function ruleParamKeys(tree: unknown): string[] {
  const keys = new Set<string>();
  const visit = (node: unknown, depth: number) => {
    if (!isRecord(node) || depth > MAX_FORMULA_DEPTH * 3) return;
    if (node.type === "param" && typeof node.key === "string") {
      keys.add(node.key);
    }
    for (const key of ["left", "right", "value", "cond", "then", "else"]) {
      if (isRecord(node[key])) visit(node[key], depth + 1);
    }
    if (Array.isArray(node.args)) {
      for (const arg of node.args) visit(arg, depth + 1);
    }
  };
  visit(tree, 1);
  return [...keys];
}

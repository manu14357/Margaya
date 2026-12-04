import { describe, expect, it } from "vitest";
import {
  countNodes,
  depthOf,
  draftOf,
  emptyDraft,
  expressionOfDraft,
  type FormulaExpression,
  formulaInputs,
  formulaResultOf,
  parseCalculation,
  printCalculation,
  readFormula,
} from "./formula";

const fields = [
  { id: "qty", name: "Quantity", type: "number" },
  { id: "cost", name: "Unit cost", type: "number" },
  { id: "due", name: "Delivery", type: "date" },
  { id: "at", name: "Downtime start", type: "datetime" },
  { id: "total", name: "Total", type: "formula" },
];
const numbers = formulaInputs(fields).numbers;

function parsed(text: string): FormulaExpression {
  const result = parseCalculation(text, numbers);
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.expression;
}

describe("parseCalculation", () => {
  it("reads fields, numbers and operators with × and ÷ first", () => {
    expect(parsed("[Quantity] * [Unit cost] + 10")).toEqual({
      type: "arithmetic",
      op: "add",
      left: {
        type: "arithmetic",
        op: "multiply",
        left: { type: "field", fieldId: "qty" },
        right: { type: "field", fieldId: "cost" },
      },
      right: { type: "number", value: 10 },
    });
  });

  it("honours parentheses and the typographic operators", () => {
    expect(parsed("([quantity] + 2) × 3 ÷ 4 − 1")).toEqual({
      type: "arithmetic",
      op: "subtract",
      left: {
        type: "arithmetic",
        op: "divide",
        left: {
          type: "arithmetic",
          op: "multiply",
          left: {
            type: "arithmetic",
            op: "add",
            left: { type: "field", fieldId: "qty" },
            right: { type: "number", value: 2 },
          },
          right: { type: "number", value: 3 },
        },
        right: { type: "number", value: 4 },
      },
      right: { type: "number", value: 1 },
    });
  });

  it("keeps a division by zero as written; the server answers it", () => {
    expect(parsed("[Quantity] / 0")).toEqual({
      type: "arithmetic",
      op: "divide",
      left: { type: "field", fieldId: "qty" },
      right: { type: "number", value: 0 },
    });
  });

  it("reads unary minus", () => {
    expect(parsed("-2.5")).toEqual({ type: "number", value: -2.5 });
    expect(parsed("-[Quantity]")).toEqual({
      type: "arithmetic",
      op: "subtract",
      left: { type: "number", value: 0 },
      right: { type: "field", fieldId: "qty" },
    });
  });

  it("explains what's wrong", () => {
    const error = (text: string) => {
      const result = parseCalculation(text, numbers);
      return result.ok ? null : result.error;
    };
    expect(error("")).toEqual({ code: "empty" });
    expect(error("   ")).toEqual({ code: "empty" });
    expect(error("[Nope] + 1")).toEqual({ code: "unknownField", name: "Nope" });
    // A formula, a date or a datetime can't be a number input.
    expect(error("[Total] + 1")).toEqual({
      code: "unknownField",
      name: "Total",
    });
    expect(error("[Delivery] + 1")).toMatchObject({ code: "unknownField" });
    expect(error("[Quantity")).toEqual({ code: "unclosedField" });
    expect(error("(1 + 2")).toEqual({ code: "missingParen" });
    expect(error("1 +")).toEqual({ code: "incomplete" });
    expect(error("1 2")).toEqual({ code: "unexpected", token: "2" });
    expect(error("1 ^ 2")).toEqual({ code: "unexpected", token: "^" });
    expect(error(")")).toEqual({ code: "unexpected", token: ")" });
    expect(error("1..2")).toMatchObject({ code: "badNumber" });
    expect(error("1e5")).toEqual({ code: "unexpected", token: "e" });
  });

  it("never evaluates code", () => {
    for (const text of [
      "alert(1)",
      "constructor.constructor('x')()",
      "$1",
      "`1`",
      "1; 2",
    ]) {
      expect(parseCalculation(text, numbers).ok).toBe(false);
    }
  });

  it("refuses huge or deeply nested input", () => {
    expect(parseCalculation("1+".repeat(300), numbers)).toEqual({
      ok: false,
      error: { code: "tooLong" },
    });
    expect(
      parseCalculation(`${"(".repeat(30)}1${")".repeat(30)}`, numbers),
    ).toMatchObject({ ok: false, error: { code: "tooComplex" } });
    expect(
      parseCalculation(
        Array.from({ length: 25 }, () => "1").join(" + "),
        numbers,
      ),
    ).toMatchObject({ ok: false, error: { code: "tooComplex" } });
    expect(parseCalculation("99999999999999", numbers)).toMatchObject({
      ok: false,
      error: { code: "badNumber" },
    });
  });
});

describe("printCalculation", () => {
  it("prints only the parentheses it needs and reads back the same tree", () => {
    for (const text of [
      "[Quantity] * [Unit cost] + 10",
      "([Quantity] + 2) * 3",
      "[Quantity] - ([Unit cost] - 1)",
      "[Quantity] / ([Unit cost] * 2)",
      "1 - 2 - 3",
    ]) {
      const tree = parsed(text);
      expect(printCalculation(tree, fields)).toBe(text);
      expect(parsed(printCalculation(tree, fields))).toEqual(tree);
    }
  });

  it("marks a deleted field", () => {
    expect(printCalculation({ type: "field", fieldId: "gone" }, fields)).toBe(
      "[?]",
    );
  });
});

describe("drafts", () => {
  it("turns each mode into its tree", () => {
    expect(
      expressionOfDraft(
        {
          mode: "addDays",
          date: "field:due",
          days: "14",
          unit: "businessDays",
        },
        numbers,
      ),
    ).toEqual({
      ok: true,
      expression: {
        type: "addDays",
        date: { type: "field", fieldId: "due" },
        days: { type: "number", value: 14 },
        unit: "businessDays",
      },
    });
    expect(
      expressionOfDraft(
        {
          mode: "daysBetween",
          from: "task:startDate",
          to: "field:at",
          unit: "days",
        },
        numbers,
      ),
    ).toEqual({
      ok: true,
      expression: {
        type: "daysBetween",
        from: { type: "taskDate", date: "startDate" },
        to: { type: "field", fieldId: "at" },
        unit: "days",
      },
    });
  });

  it("needs every part before it saves", () => {
    expect(expressionOfDraft(emptyDraft("addDays"), numbers).ok).toBe(false);
    expect(
      expressionOfDraft(
        { mode: "addDays", date: "task:dueDate", days: "1.5", unit: "days" },
        numbers,
      ).ok,
    ).toBe(false);
    expect(
      expressionOfDraft(
        { mode: "addDays", date: "task:dueDate", days: "99999", unit: "days" },
        numbers,
      ).ok,
    ).toBe(false);
    expect(expressionOfDraft(emptyDraft("daysBetween"), numbers).ok).toBe(
      false,
    );
  });

  it("reopens a saved formula in its mode", () => {
    const tree = parsed("[Quantity] * 2");
    expect(draftOf(tree, fields)).toEqual({
      mode: "calculation",
      text: "[Quantity] * 2",
    });
    expect(
      draftOf(
        {
          type: "addDays",
          date: { type: "taskDate", date: "dueDate" },
          days: { type: "number", value: -3 },
          unit: "days",
        },
        fields,
      ),
    ).toEqual({
      mode: "addDays",
      date: "task:dueDate",
      days: "-3",
      unit: "days",
    });
    // A formula only the API can write has no builder mode.
    expect(
      draftOf(
        {
          type: "addDays",
          date: { type: "taskDate", date: "dueDate" },
          days: { type: "field", fieldId: "qty" },
          unit: "days",
        },
        fields,
      ),
    ).toBeNull();
  });

  it("counts nodes and depth", () => {
    const tree = parsed("([Quantity] + 1) * 2");
    expect(countNodes(tree)).toBe(5);
    expect(depthOf(tree)).toBe(3);
  });
});

describe("readFormula", () => {
  it("reads the definition defensively", () => {
    const formula = {
      result: "date",
      expression: { type: "taskDate", date: "dueDate" },
    };
    expect(readFormula({ formula })).toEqual(formula);
    expect(formulaResultOf({ formula })).toBe("date");
    expect(readFormula({ formula: null })).toBeNull();
    expect(readFormula({})).toBeNull();
    expect(readFormula(null)).toBeNull();
    expect(readFormula({ formula: { expression: "1+1" } })).toBeNull();
  });
});

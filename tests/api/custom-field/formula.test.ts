import { describe, expect, it } from "vitest";
import {
  addBusinessDays,
  businessDaysBetween,
  dayNumber,
  dayString,
  evaluateFormula,
  evaluateRule,
  type FormulaCalendar,
  type FormulaDefinition,
  FormulaError,
  type FormulaInputs,
  formulaFieldIds,
  formulaFromFieldKeys,
  formulaTaskDates,
  formulaUsesBusinessDays,
  parseFormulaDefinition,
  parseRuleText,
  remapFormulaFields,
} from "../../../apps/api/src/custom-field/formula";

const FIELDS: Record<string, { type: string }> = {
  qty: { type: "number" },
  cost: { type: "number" },
  delivered: { type: "date" },
  stopped: { type: "datetime" },
  notes: { type: "text" },
  other: { type: "formula" },
};
const lookup = (id: string) => FIELDS[id];

const num = (value: number) => ({ type: "number", value });
const field = (fieldId: string) => ({ type: "field", fieldId });
const op = (name: string, left: unknown, right: unknown) => ({
  type: "arithmetic",
  op: name,
  left,
  right,
});

function parse(expression: unknown) {
  return parseFormulaDefinition({ expression }, lookup);
}

function parseError(input: unknown): string {
  try {
    parseFormulaDefinition(input, lookup);
  } catch (error) {
    expect(error).toBeInstanceOf(FormulaError);
    return (error as Error).message;
  }
  throw new Error("expected the formula to be refused");
}

const WEEKDAYS: FormulaCalendar = {
  workingDays: [1, 2, 3, 4, 5],
  holidays: [],
};

function inputs(
  values: Record<string, string | null>,
  overrides: Partial<FormulaInputs> = {},
): FormulaInputs {
  return {
    fields: new Map(
      Object.entries(values).map(([id, value]) => [
        id,
        { type: FIELDS[id]?.type ?? "text", value },
      ]),
    ),
    taskDates: {},
    timeZone: "UTC",
    calendar: WEEKDAYS,
    ...overrides,
  };
}

function run(expression: unknown, values: Record<string, string | null>) {
  const { definition } = parse(expression);
  return evaluateFormula(definition, inputs(values));
}

describe("parseFormulaDefinition", () => {
  it("derives a number result for arithmetic and lists the fields read", () => {
    const parsed = parse(op("multiply", field("qty"), field("cost")));
    expect(parsed.definition.result).toBe("number");
    expect(parsed.fieldIds.sort()).toEqual(["cost", "qty"]);
  });

  it("derives a date result for date plus days", () => {
    const parsed = parse({
      type: "addDays",
      date: { type: "taskDate", date: "dueDate" },
      days: num(3),
      unit: "businessDays",
    });
    expect(parsed.definition.result).toBe("date");
  });

  it("ignores a result the client claims and keeps the derived one", () => {
    const { definition } = parseFormulaDefinition(
      { result: "date", expression: op("add", num(1), num(2)) },
      lookup,
    );
    expect(definition.result).toBe("number");
  });

  it("refuses formulas that read another formula (no chains or cycles)", () => {
    expect(
      parseError({ expression: op("add", field("other"), num(1)) }),
    ).toMatch(/another formula/);
  });

  it("refuses fields of the wrong type or of another project", () => {
    expect(
      parseError({ expression: op("add", field("notes"), num(1)) }),
    ).toMatch(/number fields/);
    expect(
      parseError({
        expression: {
          type: "daysBetween",
          from: field("qty"),
          to: field("delivered"),
        },
      }),
    ).toMatch(/date fields/);
    expect(parseError({ expression: field("elsewhere") })).toMatch(
      /own project/,
    );
  });

  it("refuses dates where numbers are needed and the reverse", () => {
    expect(
      parseError({
        expression: op("add", { type: "taskDate", date: "dueDate" }, num(1)),
      }),
    ).toMatch(/number is needed|date is needed/);
  });

  it("refuses unknown parts, operators, properties and units", () => {
    expect(parseError({ expression: { type: "eval", code: "1" } })).toMatch(
      /Unknown formula part/,
    );
    expect(parseError({ expression: op("power", num(2), num(3)) })).toMatch(
      /operation/,
    );
    expect(
      parseError({ expression: { type: "number", value: 1, extra: true } }),
    ).toMatch(/Unknown formula property/);
    expect(
      parseError({
        expression: {
          type: "addDays",
          date: field("delivered"),
          days: num(1),
          unit: "weeks",
        },
      }),
    ).toMatch(/day unit/);
    expect(parseError({ expression: null })).toMatch(/needs an expression/);
    expect(parseError("1 + 1")).toMatch(/needs an expression/);
  });

  it("refuses non-finite and huge constants", () => {
    expect(parseError({ expression: num(Number.NaN) })).toMatch(/between/);
    expect(parseError({ expression: num(1e13) })).toMatch(/between/);
    expect(parseError({ expression: { type: "number", value: "1" } })).toMatch(
      /between/,
    );
  });

  it("refuses deep nesting, too many parts and oversized payloads", () => {
    let deep: unknown = num(1);
    for (let i = 0; i < 12; i++) deep = op("add", deep, num(1));
    expect(parseError({ expression: deep })).toMatch(/nest at most/);

    // Wide but shallow: more parts than allowed.
    const wide = op(
      "add",
      op("add", op("add", num(1), num(1)), op("add", num(1), num(1))),
      op("add", op("add", num(1), num(1)), op("add", num(1), num(1))),
    );
    const wider = op("add", op("add", wide, wide), op("add", wide, wide));
    expect(parseError({ expression: wider })).toMatch(/at most 40 parts/);

    expect(
      parseError({
        expression: { type: "number", value: 1 },
        result: "x".repeat(10_000),
      }),
    ).toMatch(/too long/);
  });

  it("refuses prototype tricks without crashing", () => {
    expect(
      parseError({
        expression: JSON.parse('{"__proto__": {"type": "number"}}'),
      }),
    ).toMatch(/needs a type/);
    expect(parseError({ expression: { type: "constructor" } })).toMatch(
      /Unknown formula part/,
    );
  });
});

describe("evaluateFormula", () => {
  it("does number arithmetic with constants", () => {
    expect(
      run(op("add", op("multiply", field("qty"), field("cost")), num(10)), {
        qty: "3",
        cost: "2.5",
      }),
    ).toBe("17.5");
    expect(run(op("subtract", field("qty"), num(5)), { qty: "3" })).toBe("-2");
  });

  it("leaves the value empty on division by zero or a missing input", () => {
    expect(run(op("divide", field("qty"), num(0)), { qty: "3" })).toBe("");
    expect(run(op("divide", field("qty"), field("cost")), { qty: "3" })).toBe(
      "",
    );
    expect(run(op("add", field("qty"), num(1)), { qty: "abc" })).toBe("");
  });

  it("rounds to twelve significant digits and never writes -0", () => {
    expect(run(op("divide", num(1), num(3)), {})).toBe("0.333333333333");
    expect(run(op("multiply", num(-1), num(0)), {})).toBe("0");
  });

  it("refuses to overflow into Infinity", () => {
    expect(
      run(op("multiply", op("multiply", num(1e12), num(1e12)), num(1e12)), {}),
    ).toBe("1e+36");
    // A stored number near the float limit times a constant overflows.
    expect(run(op("multiply", field("qty"), num(1e12)), { qty: "1e300" })).toBe(
      "",
    );
  });

  it("adds calendar days to a date field and a task date", () => {
    expect(
      run(
        { type: "addDays", date: field("delivered"), days: num(14) },
        { delivered: "2026-12-25" },
      ),
    ).toBe("2027-01-08");
    const { definition } = parse({
      type: "addDays",
      date: { type: "taskDate", date: "dueDate" },
      days: num(-1),
    });
    expect(
      evaluateFormula(
        definition,
        inputs(
          {},
          { taskDates: { dueDate: new Date("2026-03-01T00:00:00Z") } },
        ),
      ),
    ).toBe("2026-02-28");
  });

  it("reads task dates as days in the workspace's time zone", () => {
    const { definition } = parse({
      type: "addDays",
      date: { type: "taskDate", date: "dueDate" },
      days: num(0),
    });
    // 23:30 UTC is already the next day in Kolkata.
    const taskDates = { dueDate: new Date("2026-05-10T23:30:00Z") };
    expect(evaluateFormula(definition, inputs({}, { taskDates }))).toBe(
      "2026-05-10",
    );
    expect(
      evaluateFormula(
        definition,
        inputs({}, { taskDates, timeZone: "Asia/Kolkata" }),
      ),
    ).toBe("2026-05-11");
  });

  it("adds business days skipping weekends and holidays", () => {
    // 2026-12-04 is a Friday.
    expect(
      run(
        {
          type: "addDays",
          date: field("delivered"),
          days: num(1),
          unit: "businessDays",
        },
        { delivered: "2026-12-04" },
      ),
    ).toBe("2026-12-07");
    const { definition } = parse({
      type: "addDays",
      date: field("delivered"),
      days: num(3),
      unit: "businessDays",
    });
    expect(
      evaluateFormula(
        definition,
        inputs(
          { delivered: "2026-12-04" },
          {
            calendar: {
              workingDays: [1, 2, 3, 4, 5],
              holidays: ["2026-12-08"],
            },
          },
        ),
      ),
    ).toBe("2026-12-10");
  });

  it("counts days and business days between two dates", () => {
    const between = (unit: string) =>
      run(
        {
          type: "daysBetween",
          from: field("delivered"),
          to: field("stopped"),
          unit,
        },
        { delivered: "2026-12-07", stopped: "2026-12-14T10:00:00.000Z" },
      );
    expect(between("days")).toBe("7");
    expect(between("businessDays")).toBe("5");
    expect(
      run(
        {
          type: "daysBetween",
          from: field("delivered"),
          to: field("delivered"),
        },
        { delivered: "2026-12-07" },
      ),
    ).toBe("0");
  });

  it("leaves dates outside the supported range empty", () => {
    expect(
      run(
        { type: "addDays", date: field("delivered"), days: num(40_000) },
        { delivered: "2026-01-01" },
      ),
    ).toBe("");
    expect(
      run(
        {
          type: "addDays",
          date: field("delivered"),
          days: num(10_000),
          unit: "businessDays",
        },
        { delivered: "2026-01-01" },
      ),
    ).toBe("");
  });
});

describe("business day arithmetic", () => {
  const monday = dayNumber("2026-12-07") as number;

  it("is consistent both ways", () => {
    const calendar: FormulaCalendar = {
      workingDays: [1, 2, 3, 4, 5],
      holidays: ["2026-12-25", "2027-01-01", "2026-12-26"],
    };
    for (const days of [1, 4, 5, 13, 60, 250, -1, -7, -250]) {
      const target = addBusinessDays(monday, days, calendar);
      expect(target).not.toBeNull();
      expect(businessDaysBetween(monday, target as number, calendar)).toBe(
        days,
      );
    }
  });

  it("matches a day-by-day walk over long spans", () => {
    const calendar: FormulaCalendar = {
      workingDays: [0, 2, 4],
      holidays: ["2027-02-02", "2027-03-04", "2027-03-07"],
    };
    let walked = 0;
    let day = monday;
    while (walked < 200) {
      day += 1;
      const weekday = (((day + 4) % 7) + 7) % 7;
      const text = dayString(day) as string;
      if ([0, 2, 4].includes(weekday) && !calendar.holidays.includes(text)) {
        walked += 1;
      }
    }
    expect(addBusinessDays(monday, 200, calendar)).toBe(day);
  });

  it("gives up instead of looping when nothing is a working day", () => {
    expect(
      addBusinessDays(monday, 5, { workingDays: [], holidays: [] }),
    ).toBeNull();
  });
});

describe("binary arithmetic", () => {
  it("never shows in a formula's value", () => {
    const value = (left: number, right: number) =>
      evaluateFormula(
        {
          result: "number",
          expression: op("multiply", num(left), num(right)),
        } as FormulaDefinition,
        {} as FormulaInputs,
      );
    expect(value(0.07, 100)).toBe("7");
    expect(value(1.15, 100)).toBe("115");
  });

  it("never moves ceil, floor and round to the next number", () => {
    const value = (text: string) => evaluateRule(parseRuleText(text), {});
    expect(value("ceil(0.07 * 100)")).toBe(7);
    expect(value("floor(1.15 * 100)")).toBe(115);
    expect(value("round(1.005 * 100)")).toBe(101);
    expect(value("ceil(7.0001)")).toBe(8);
    expect(value("floor(6.9999)")).toBe(6);
    expect(value("ceil(-2.5)")).toBe(-2);
  });
});

describe("formula helpers", () => {
  const definition = parse({
    type: "daysBetween",
    from: { type: "taskDate", date: "createdAt" },
    to: field("delivered"),
    unit: "businessDays",
  }).definition as FormulaDefinition;

  it("lists what a stored formula reads", () => {
    expect(formulaFieldIds(definition)).toEqual(["delivered"]);
    expect([...formulaTaskDates(definition)]).toEqual(["createdAt"]);
    expect(formulaUsesBusinessDays(definition)).toBe(true);
    expect(formulaFieldIds("garbage")).toEqual([]);
  });

  it("remaps copied field ids and drops a formula whose input is gone", () => {
    const copied = remapFormulaFields(
      definition,
      new Map([["delivered", "delivered-copy"]]),
    );
    expect(formulaFieldIds(copied)).toEqual(["delivered-copy"]);
    expect(remapFormulaFields(definition, new Map())).toBeNull();
  });

  it("turns template field keys into ids", () => {
    expect(
      formulaFromFieldKeys(
        {
          type: "addDays",
          date: { type: "field", fieldKey: "due" },
          days: num(2),
        },
        (key) => (key === "due" ? "id-1" : undefined),
      ),
    ).toEqual({
      type: "addDays",
      date: { type: "field", fieldId: "id-1" },
      days: num(2),
    });
    expect(
      formulaFromFieldKeys(
        { type: "field", fieldKey: "nope" },
        () => undefined,
      ),
    ).toBeNull();
  });
});

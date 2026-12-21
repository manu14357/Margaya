import { describe, expect, it, vi } from "vitest";

vi.mock("../../../apps/api/src/database", () => ({ default: {} }));

const { checkRuleExpression, evaluateRule, parseRuleText, ruleParamKeys } =
  await import("../../../apps/api/src/custom-field/formula");
const { answersHash, runConfiguration } = await import(
  "../../../apps/api/src/configurator/engine"
);

type EngineInput = Parameters<typeof runConfiguration>[0];

const run = (
  text: string,
  answers: Record<string, number | string | boolean | null>,
) => evaluateRule(parseRuleText(text), answers);

describe("rule expressions", () => {
  it("reads arithmetic with the usual precedence", () => {
    expect(run("length / 1000 * 2 + 1", { length: 1500 })).toBe(4);
    expect(run("-(2 + 3) * 2", {})).toBe(-10);
  });

  it("compares text case by case and joins tests with and, or, not", () => {
    expect(
      run('material = "steel" and length > 500', {
        material: "steel",
        length: 600,
      }),
    ).toBe(true);
    expect(
      run('material = "steel" and length > 500', {
        material: "steel",
        length: 400,
      }),
    ).toBe(false);
    expect(
      run('not (material = "steel") or painted', {
        material: "steel",
        painted: true,
      }),
    ).toBe(true);
  });

  it("supports if() and the functions", () => {
    expect(run("if(painted, 2, 1)", { painted: false })).toBe(1);
    expect(run("max(1, ceil(length / 300))", { length: 1000 })).toBe(4);
  });

  it("rounds the number people see, not the noise behind it", () => {
    expect(run("ceil(0.07 * 100)", {})).toBe(7);
    expect(run("floor(1.15 * 100)", {})).toBe(115);
    expect(run("round(1.005 * 100)", {})).toBe(101);
    expect(run("ceil(length / 300)", { length: 900.000001 })).toBe(4);
    expect(run("length * 0.1 <= 0.3", { length: 3 })).toBe(true);
    expect(run("length * 0.1 = 0.3", { length: 3 })).toBe(true);
    expect(run("length > 0.3", { length: 0.30001 })).toBe(true);
  });

  it("gives null for a missing answer", () => {
    expect(run("length * 2", { length: null })).toBeNull();
  });

  it("is a parser, not code: names and calls outside the grammar fail", () => {
    expect(() => parseRuleText("process.exit(1)")).toThrow();
    expect(() => parseRuleText("eval(1)")).toThrow(/not a function/);
    expect(() => parseRuleText("constructor.constructor('x')()")).toThrow();
    expect(() => parseRuleText("")).toThrow(/Write an expression/);
    expect(() => parseRuleText("1 +")).toThrow();
  });

  it("checks types against the questions", () => {
    const types = () =>
      ({ length: "number", material: "text", painted: "boolean" }) as Record<
        string,
        "number" | "text" | "boolean"
      >;
    const typeOf = (key: string) => types()[key];
    expect(
      checkRuleExpression(parseRuleText("length * 2"), typeOf, "number"),
    ).toBe("number");
    expect(() =>
      checkRuleExpression(parseRuleText("length * 2"), typeOf, "boolean"),
    ).toThrow();
    expect(() =>
      checkRuleExpression(parseRuleText("width * 2"), typeOf),
    ).toThrow();
    expect(() =>
      checkRuleExpression(parseRuleText("material * 2"), typeOf),
    ).toThrow();
  });

  it("lists the answers a tree reads", () => {
    expect(
      ruleParamKeys(parseRuleText("if(painted, length, width)")).sort(),
    ).toEqual(["length", "painted", "width"]);
  });
});

const expression = (text: string) => ({
  text,
  tree: parseRuleText(text) as never,
});

function family(overrides: Partial<EngineInput> = {}): EngineInput {
  return {
    parameters: [
      {
        id: "p-length",
        key: "length",
        label: "Length",
        type: "number",
        options: [],
        unit: "mm",
        min: "100",
        max: "4000",
        defaultValue: null,
        required: true,
      },
      {
        id: "p-material",
        key: "material",
        label: "Material",
        type: "choice",
        options: ["Steel", "Aluminium"],
        unit: null,
        min: null,
        max: null,
        defaultValue: "Steel",
        required: true,
      },
      {
        id: "p-painted",
        key: "painted",
        label: "Painted",
        type: "boolean",
        options: [],
        unit: null,
        min: null,
        max: null,
        defaultValue: "no",
        required: false,
      },
    ],
    rules: [
      {
        id: "r-steel",
        kind: "line",
        label: "Steel bar",
        componentItemId: "steel",
        operationName: null,
        parameterId: null,
        expressions: {
          when: expression('material = "Steel"'),
          quantity: expression("length / 1000"),
        },
        options: [],
        message: null,
      },
      {
        id: "r-alu",
        kind: "line",
        label: "Aluminium bar",
        componentItemId: "alu",
        operationName: null,
        parameterId: null,
        expressions: {
          when: expression('material = "Aluminium"'),
          quantity: expression("length / 1000"),
        },
        options: [],
        message: null,
      },
      {
        id: "r-paint",
        kind: "operation",
        label: null,
        componentItemId: null,
        operationName: "Paint",
        parameterId: null,
        expressions: {
          when: expression("painted"),
          run: expression("length / 100"),
        },
        options: [],
        message: null,
      },
      {
        id: "r-price",
        kind: "price",
        label: "Paint",
        componentItemId: null,
        operationName: null,
        parameterId: null,
        expressions: {
          when: expression("painted"),
          amount: expression("12.5"),
        },
        options: [],
        message: null,
      },
      {
        id: "r-allowed",
        kind: "allowed",
        label: null,
        componentItemId: null,
        operationName: null,
        parameterId: "p-length",
        expressions: {
          when: expression('material = "Steel"'),
          min: expression("500"),
          max: expression("3000"),
        },
        options: [],
        message: "Steel comes from 500 to 3000 mm",
      },
    ],
    lines: [
      {
        id: "l1",
        componentItemId: "steel",
        number: "RAW-1",
        name: "Steel bar",
        quantity: "1",
        unitCode: "m",
        lineType: "normal",
        operationName: null,
      },
      {
        id: "l2",
        componentItemId: "alu",
        number: "RAW-2",
        name: "Aluminium bar",
        quantity: "1",
        unitCode: "m",
        lineType: "normal",
        operationName: null,
      },
      {
        id: "l3",
        componentItemId: "screw",
        number: "HW-1",
        name: "Screw",
        quantity: "4",
        unitCode: "pc",
        lineType: "normal",
        operationName: null,
      },
    ],
    operations: [
      { id: "o1", name: "Cut", setupMinutes: "5", runMinutes: "2" },
      { id: "o2", name: "Paint", setupMinutes: "10", runMinutes: "1" },
    ],
    answers: {},
    ...overrides,
  };
}

describe("runConfiguration", () => {
  it("picks lines and quantities by the answers and leaves the others out", () => {
    const result = runConfiguration(family({ answers: { length: 2000 } }));
    expect(result.problems).toEqual([]);
    expect(
      result.bom.map((line) => [line.componentItemId, line.quantity]),
    ).toEqual([
      ["steel", "2"],
      ["screw", "4"],
    ]);
    expect(result.leftOut.map((line) => line.componentItemId)).toEqual(["alu"]);
    expect(result.operationsLeftOut).toEqual(["Paint"]);
    expect(result.priceAdjustment).toBe("0");
  });

  it("adds a step's time and a price change when a test holds", () => {
    const result = runConfiguration(
      family({
        answers: { length: 2000, material: "aluminium", painted: "yes" },
      }),
    );
    expect(result.answers.material).toBe("Aluminium");
    expect(result.bom.map((line) => line.componentItemId)).toEqual([
      "alu",
      "screw",
    ]);
    const paint = result.routing.find((step) => step.name === "Paint");
    expect(paint?.runMinutes).toBe("20");
    expect(result.priceAdjustment).toBe("12.5");
  });

  it("doesn't name the price rule whose amount can't be worked out", () => {
    const base = family({ answers: { length: 2000, painted: true } });
    const rules = base.rules.map((rule) =>
      rule.kind === "price"
        ? {
            ...rule,
            expressions: { amount: expression("1 / (length - 2000)") },
          }
        : rule,
    );
    const result = runConfiguration({ ...base, rules });
    expect(result.priceLines).toEqual([]);
    expect(result.problems.map((problem) => problem.message)).toEqual([
      "The price change can't be worked out from these answers",
    ]);
  });

  it("narrows allowed values: Length 500 to 3000 if Material = Steel", () => {
    const steel = runConfiguration(family({ answers: { length: 3500 } }));
    expect(steel.problems.map((problem) => problem.message)).toEqual([
      "Steel comes from 500 to 3000 mm",
    ]);
    expect(steel.allowed.find((range) => range.key === "length")).toMatchObject(
      { min: 500, max: 3000 },
    );
    const alu = runConfiguration(
      family({ answers: { length: 3500, material: "Aluminium" } }),
    );
    expect(alu.problems).toEqual([]);
  });

  it("reports a missing or wrong answer", () => {
    const result = runConfiguration(family({ answers: { material: "Wood" } }));
    expect(result.problems.map((problem) => problem.key).sort()).toEqual([
      "length",
      "material",
    ]);
  });

  it("gives the same hash for the same answers", () => {
    const a = runConfiguration(
      family({ answers: { length: 2000, painted: true } }),
    );
    const b = runConfiguration(
      family({ answers: { painted: "yes", length: "2000" } }),
    );
    const hash = (
      answers: Record<string, unknown>,
      kitMethodIds: string[] = [],
    ) =>
      answersHash({
        familyRevision: 1,
        methodId: "m",
        kitMethodIds,
        answers,
      } as never);
    expect(hash(a.answers)).toBe(hash(b.answers));
    expect(hash(a.answers)).not.toBe(hash({ ...a.answers, length: 2001 }));
    // Another version of a kit inside the method is another parts list.
    expect(hash(a.answers, ["k1", "k2"])).toBe(hash(a.answers, ["k2", "k1"]));
    expect(hash(a.answers, ["k1", "k2"])).not.toBe(
      hash(a.answers, ["k1", "k3"]),
    );
  });
});

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  ConfiguratorParameter,
  ConfiguratorRule,
  MaterialProperty,
} from "@/fetchers/configurator/configurator";
import { AnswerForm, initialAnswers, toAnswers } from "./configurator-ui";
import { RuleText } from "./item-configure-tab";
import { choicesFor } from "./item-material-section";
import { keyFromLabel } from "./parameter-dialog";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
    i18n: { language: "en-US", resolvedLanguage: "en-US" },
  }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));

afterEach(cleanup);

const parameter = (
  key: string,
  type: ConfiguratorParameter["type"],
  extra: Partial<ConfiguratorParameter> = {},
): ConfiguratorParameter => ({
  id: `p-${key}`,
  key,
  label: key,
  type,
  groupId: null,
  options: [],
  unit: null,
  min: null,
  max: null,
  defaultValue: null,
  required: true,
  help: null,
  position: 0,
  ...extra,
});

const parameters = [
  parameter("length", "number", {
    min: "100",
    max: "4000",
    unit: "mm",
    defaultValue: "1000",
  }),
  parameter("material", "choice", { options: ["Steel", "Aluminium"] }),
  parameter("painted", "boolean", { defaultValue: "yes" }),
];

describe("answers", () => {
  it("starts from the defaults, or from saved answers", () => {
    expect(initialAnswers(parameters)).toEqual({
      length: "1000",
      material: "",
      painted: true,
    });
    expect(
      initialAnswers(parameters, {
        length: 2500,
        material: "Steel",
        painted: false,
      }),
    ).toEqual({
      length: "2500",
      material: "Steel",
      painted: false,
    });
  });

  it("sends numbers as numbers and empty answers as null", () => {
    expect(
      toAnswers(parameters, { length: " 1500 ", material: "", painted: false }),
    ).toEqual({
      length: 1500,
      material: null,
      painted: false,
    });
    // Text that is not a number goes as typed, so the API names the problem.
    expect(
      toAnswers(parameters, {
        length: "long",
        material: "Steel",
        painted: true,
      }).length,
    ).toBe("long");
  });
});

describe("AnswerForm", () => {
  it("says so when there are no questions", () => {
    render(
      <AnswerForm
        idPrefix="t"
        family={{ parameters: [], groups: [] }}
        draft={{}}
        onChange={vi.fn()}
      />,
    );
    expect(screen.getByText("configurator:answers.noQuestions")).toBeTruthy();
  });

  it("shows the range the rules allow and reports typed answers", () => {
    const onChange = vi.fn();
    render(
      <AnswerForm
        idPrefix="t"
        family={{ parameters, groups: [] }}
        allowed={[{ key: "length", min: 500, max: 3000, options: null }]}
        draft={initialAnswers(parameters)}
        onChange={onChange}
      />,
    );
    expect(
      screen.getByText(/configurator:answers.between.*"min":500.*"max":3000/),
    ).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/length/), {
      target: { value: "1200" },
    });
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ length: "1200" }),
    );
  });
});

describe("RuleText", () => {
  const rule: ConfiguratorRule = {
    id: "r1",
    kind: "price",
    label: "Paint",
    componentItemId: null,
    componentNumber: null,
    componentName: null,
    operationName: null,
    parameterId: null,
    hidden: false,
    expressions: { amount: "25", when: "painted" },
    options: [],
    message: null,
    position: 0,
  };

  it("lists the condition before the amount", () => {
    render(<RuleText rule={rule} name="Paint" />);
    expect(screen.getByText("Paint")).toBeTruthy();
    expect(
      screen.getByText(/fields.when: painted · .*fields.amount: 25/),
    ).toBeTruthy();
  });

  it("says a price rule is hidden, with no empty field", () => {
    render(
      <RuleText
        rule={{ ...rule, hidden: true, label: null, expressions: {} }}
        name="configurator:rules.kinds.price"
      />,
    );
    expect(screen.getByText("configurator:rules.priceHidden")).toBeTruthy();
    expect(screen.getAllByText("configurator:rules.kinds.price")).toHaveLength(
      1,
    );
    expect(screen.queryByText(/fields\./)).toBeNull();
  });
});

describe("helpers", () => {
  it("makes a rule key from a question", () => {
    expect(keyFromLabel("Length (mm)")).toBe("length_mm");
    expect(keyFromLabel("2nd colour")).toBe("nd_colour");
    expect(keyFromLabel("Größe")).toBe("grosse");
    expect(keyFromLabel("Länge")).toBe("lange");
  });

  it("offers grades of the chosen substance only, and archived ones only when chosen", () => {
    const property = (
      id: string,
      kind: MaterialProperty["kind"],
      parentId: string | null,
      archived = false,
    ) =>
      ({
        id,
        kind,
        code: id,
        name: id,
        parentId,
        position: 0,
        archivedAt: archived ? "2026-01-01" : null,
      }) as MaterialProperty;
    const all = [
      property("steel", "substance", null),
      property("alu", "substance", null),
      property("s235", "grade", "steel"),
      property("s355", "grade", "steel", true),
      property("6061", "grade", "alu"),
    ];
    const ids = (choice: Parameters<typeof choicesFor>[2]) =>
      choicesFor(all, "grade", choice).map((entry) => entry.id);
    expect(ids({ substanceId: "steel" })).toEqual(["s235"]);
    expect(ids({ substanceId: "steel", gradeId: "s355" })).toEqual([
      "s235",
      "s355",
    ]);
    expect(ids({})).toEqual([]);
  });
});

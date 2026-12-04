import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  emptyDraft,
  expressionOfDraft,
  type FormulaDraft,
  formulaInputs,
} from "@/lib/custom-field/formula";
import FormulaBuilder, { formulaSummary } from "./formula-builder";

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options ? `${key} ${JSON.stringify(options)}` : key,
  }),
}));

afterEach(cleanup);

const fields = [
  { id: "qty", name: "Quantity", type: "number" },
  { id: "cost", name: "Unit cost", type: "number" },
  { id: "due", name: "Delivery", type: "date" },
  { id: "f", name: "Other formula", type: "formula" },
];

function Harness({ onParsed }: { onParsed: (value: unknown) => void }) {
  const [draft, setDraft] = useState<FormulaDraft>(emptyDraft("addDays"));
  const parsed = expressionOfDraft(draft, formulaInputs(fields).numbers);
  onParsed(parsed);
  return (
    <FormulaBuilder
      fields={fields}
      draft={draft}
      onDraftChange={setDraft}
      error={parsed.ok ? null : parsed.error}
    />
  );
}

describe("FormulaBuilder", () => {
  it("builds a calculation from text and explains mistakes", () => {
    const onParsed = vi.fn();
    render(<Harness onParsed={onParsed} />);
    fireEvent.click(
      screen.getByRole("button", {
        name: "settings:customFields.formula.modes.calculation",
      }),
    );
    // Only number fields are offered, never another formula.
    expect(screen.queryByRole("button", { name: /Other formula/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Quantity/ }));
    const input = screen.getByLabelText(
      "settings:customFields.formula.expression",
    );
    expect(input).toHaveValue("[Quantity]");

    fireEvent.change(input, { target: { value: "[Quantity] * [Nope]" } });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "settings:customFields.formula.errors.unknownField",
    );
    expect(input).toHaveAttribute("aria-invalid", "true");

    fireEvent.change(input, { target: { value: "([Quantity] + 1) / 0" } });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(onParsed).toHaveBeenLastCalledWith({
      ok: true,
      expression: {
        type: "arithmetic",
        op: "divide",
        left: {
          type: "arithmetic",
          op: "add",
          left: { type: "field", fieldId: "qty" },
          right: { type: "number", value: 1 },
        },
        right: { type: "number", value: 0 },
      },
    });
  });

  it("starts with an add-days draft that needs a date first", () => {
    const onParsed = vi.fn();
    render(<Harness onParsed={onParsed} />);
    expect(
      screen.getByRole("button", {
        name: "settings:customFields.formula.modes.addDays",
      }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(onParsed).toHaveBeenLastCalledWith({
      ok: false,
      error: { code: "incomplete" },
    });
    // The missing parts aren't flagged as an error yet.
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("formulaSummary", () => {
  const t = (key: string, options?: Record<string, unknown>) =>
    options ? `${key} ${JSON.stringify(options)}` : key;

  it("describes each kind of formula", () => {
    expect(
      formulaSummary(
        {
          type: "addDays",
          date: { type: "field", fieldId: "due" },
          days: { type: "number", value: 5 },
          unit: "businessDays",
        },
        fields,
        t,
      ),
    ).toBe(
      'settings:customFields.formula.summary.addBusinessDays {"date":"Delivery","count":5}',
    );
    expect(
      formulaSummary(
        {
          type: "daysBetween",
          from: { type: "taskDate", date: "startDate" },
          to: { type: "field", fieldId: "gone" },
          unit: "days",
        },
        fields,
        t,
      ),
    ).toBe(
      'settings:customFields.formula.summary.daysBetween {"from":"settings:customFields.formula.taskDates.startDate","to":"settings:customFields.formula.deletedField"}',
    );
    expect(
      formulaSummary(
        {
          type: "arithmetic",
          op: "multiply",
          left: { type: "field", fieldId: "qty" },
          right: { type: "field", fieldId: "cost" },
        },
        fields,
        t,
      ),
    ).toBe("[Quantity] * [Unit cost]");
  });
});

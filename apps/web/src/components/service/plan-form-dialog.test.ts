import { describe, expect, it, vi } from "vitest";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  initReactI18next: { type: "3rdParty", init: () => undefined },
}));

const { planDraftOf, planDraftProblems, planInput } = await import(
  "./plan-form-dialog"
);

describe("plan form", () => {
  const draft = (over = {}) => ({
    ...planDraftOf(null, "unit-1"),
    name: "Yearly",
    everyMonths: "12",
    ...over,
  });

  it("starts from the unit with a two-week lead", () => {
    expect(planDraftOf(null, "unit-1")).toMatchObject({
      unitId: "unit-1",
      leadDays: "14",
      active: true,
    });
  });

  it("needs a unit, a name and months or hours", () => {
    expect(planDraftProblems(draft())).toEqual([]);
    expect(
      planDraftProblems(draft({ unitId: null, name: " ", everyMonths: "" })),
    ).toEqual(["unit", "name", "interval"]);
    expect(planDraftProblems(draft({ everyMonths: "121" }))).toEqual([
      "months",
    ]);
    expect(planDraftProblems(draft({ everyHours: "1.5" }))).toEqual(["hours"]);
    expect(planDraftProblems(draft({ leadDays: "400" }))).toEqual(["lead"]);
  });

  it("sends the next due day only for plans by months", () => {
    expect(planInput(draft({ nextDueOn: "2027-06-01" }))).toMatchObject({
      everyMonths: 12,
      everyHours: null,
      nextDueOn: "2027-06-01",
      leadDays: 14,
      instructions: null,
    });
    expect(
      planInput(
        draft({ everyMonths: "", everyHours: "500", nextDueOn: "2027-06-01" }),
      ),
    ).toMatchObject({ everyMonths: null, everyHours: 500, nextDueOn: null });
  });
});

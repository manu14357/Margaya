import { describe, expect, it } from "vitest";
import type { InspectionChecklist } from "@/fetchers/inspection/inspection";
import { toDraft, toInput } from "./checklist-editor";

type Item = InspectionChecklist["sections"][number]["items"][number];

function checklist(item: Partial<Item>): InspectionChecklist {
  return {
    name: "Bore check",
    description: null,
    passScore: 100,
    followUpMode: "manual",
    followUpProjectId: null,
    followUpAssigneeId: null,
    followUpDueDays: null,
    sections: [
      {
        id: "dims",
        title: "Dimensions",
        items: [
          {
            id: "bore",
            kind: "number",
            label: "Bore",
            help: null,
            required: true,
            photoOnFail: false,
            critical: false,
            weight: 1,
            min: null,
            max: null,
            unit: "mm",
            ...item,
          },
        ],
      },
    ],
  } as unknown as InspectionChecklist;
}

const toleranced = checklist({
  min: 12.498,
  max: 12.518,
  nominal: 12.5,
  tolPlus: 0.018,
  tolMinus: 0.002,
});

function savedItem(draft: ReturnType<typeof toDraft>) {
  const result = toInput(draft);
  if (!result.ok) throw new Error(result.error);
  return result.input.sections[0]?.items[0];
}

/** The draft with its only item changed. */
function edit(
  draft: ReturnType<typeof toDraft>,
  patch: Partial<ReturnType<typeof toDraft>["sections"][number]["items"][0]>,
) {
  return {
    ...draft,
    sections: draft.sections.map((section) => ({
      ...section,
      items: section.items.map((item) => ({ ...item, ...patch })),
    })),
  };
}

describe("a number item's limits", () => {
  it("keeps the nominal and tolerances of a checklist that is edited", () => {
    expect(savedItem(toDraft(toleranced))).toMatchObject({
      id: "bore",
      nominal: 12.5,
      tolPlus: 0.018,
      tolMinus: 0.002,
      min: null,
      max: null,
    });
  });

  it("sends a lowest and highest value without a nominal", () => {
    const item = savedItem(toDraft(checklist({ min: 2, max: 5 })));
    expect(item).toMatchObject({ min: 2, max: 5 });
    expect(item).not.toHaveProperty("nominal");
  });

  it("drops the nominal when the item goes back to a range", () => {
    const item = savedItem(edit(toDraft(toleranced), { limits: "range" }));
    expect(item).toMatchObject({ min: 12.498, max: 12.518 });
    expect(item).not.toHaveProperty("nominal");
  });

  it("asks for a tolerance beside a nominal, as a positive number", () => {
    const draft = toDraft(toleranced);
    expect(toInput(edit(draft, { tolPlus: "", tolMinus: "" }))).toEqual({
      ok: false,
      error: "inspections:builder.errorTolerance",
    });
    expect(toInput(edit(draft, { tolMinus: "-0,002" }))).toEqual({
      ok: false,
      error: "inspections:builder.errorToleranceSign",
    });
  });
});

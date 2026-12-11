import { describe, expect, it } from "vitest";
import {
  type ComparableStep,
  compareSteps,
} from "../../../apps/api/src/work-instruction/compare";

const step = (id: string, patch: Partial<ComparableStep> = {}) => ({
  id,
  title: id.replace(/\d$/, ""),
  content: "",
  videoUrl: null,
  media: [],
  checkKind: null,
  checkLabel: null,
  required: false,
  min: null,
  max: null,
  unit: null,
  options: [],
  ...patch,
});

const summary = (from: ComparableStep[], to: ComparableStep[]) =>
  compareSteps(from, to).map(({ change, from: a, to: b, fields }) =>
    [change, a?.place ?? "-", b?.place ?? "-", ...fields].join(" "),
  );

describe("comparing two versions", () => {
  it("finds steps again although their ids are new", () => {
    expect(
      summary([step("Read1"), step("Cut1")], [step("Read2"), step("Cut2")]),
    ).toEqual(["same 1 1", "same 2 2"]);
  });

  it("tells added, removed, changed and renamed steps", () => {
    const changes = compareSteps(
      [
        step("Read1"),
        step("Cut1", { content: "Slowly" }),
        step("Sweep1"),
        step("Weld1", { checkKind: "number", max: "5" }),
      ],
      [
        step("Read2"),
        step("Saw2", { content: "Slowly" }),
        step("Weld2", { checkKind: "number", max: "6", required: true }),
        step("Paint2"),
      ],
    );
    const of = (change: string) =>
      changes.filter((entry) => entry.change === change);
    expect(of("changed").map((entry) => entry.fields)).toEqual([
      ["title"],
      ["check", "required"],
    ]);
    expect(of("added").map((entry) => entry.to?.id)).toEqual(["Paint2"]);
    expect(of("removed").map((entry) => entry.from?.id)).toEqual(["Sweep1"]);
  });

  it("calls only the step that changed place moved", () => {
    const changes = summary(
      [step("A1"), step("B1"), step("C1")],
      [step("C2"), step("A2"), step("B2")],
    );
    expect(changes).toEqual(["moved 3 1", "same 1 2", "same 2 3"]);
  });
});

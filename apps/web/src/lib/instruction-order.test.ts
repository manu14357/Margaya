import type { PosedPart } from "@margaya/file-preview";
import { describe, expect, it } from "vitest";
import { suggestStepOrder } from "./instruction-order";

// Frame
//   Base
//   Motor unit
//     Motor
//     Bracket
//   Cover
const tree: PosedPart[] = [
  { id: "frame", name: "Frame", group: true, depth: 0 },
  { id: "base", name: "Base", group: false, depth: 1 },
  { id: "unit", name: "Motor unit", group: true, depth: 1 },
  { id: "motor", name: "Motor", group: false, depth: 2 },
  { id: "bracket", name: "Bracket", group: false, depth: 2 },
  { id: "cover", name: "Cover", group: false, depth: 1 },
];

describe("suggestStepOrder", () => {
  it("puts parts before the assembly that holds them, then model order", () => {
    expect(
      suggestStepOrder(tree, [
        { id: "fit-cover", partIds: ["cover"] },
        { id: "mount-unit", partIds: ["unit"] },
        { id: "bolt-motor", partIds: ["motor", "bracket"] },
        { id: "place-base", partIds: ["base"] },
      ]),
    ).toEqual(["place-base", "bolt-motor", "mount-unit", "fit-cover"]);
  });

  it("keeps steps without a view on this model in their place", () => {
    expect(
      suggestStepOrder(tree, [
        { id: "read-safety", partIds: null },
        { id: "fit-cover", partIds: ["cover"] },
        { id: "check", partIds: [] },
        { id: "place-base", partIds: ["base"] },
        { id: "other-file", partIds: ["not-in-this-model"] },
      ]),
    ).toEqual([
      "read-safety",
      "place-base",
      "check",
      "fit-cover",
      "other-file",
    ]);
  });

  it("changes nothing when the order already follows the model", () => {
    const steps = [
      { id: "a", partIds: ["base"] },
      { id: "b", partIds: ["motor"] },
      { id: "c", partIds: ["unit"] },
      { id: "d", partIds: ["cover"] },
    ];
    expect(suggestStepOrder(tree, steps)).toEqual(["a", "b", "c", "d"]);
  });

  it("keeps the current order between steps at the same place", () => {
    expect(
      suggestStepOrder(tree, [
        { id: "second", partIds: ["base"] },
        { id: "first", partIds: ["base"] },
      ]),
    ).toEqual(["second", "first"]);
  });

  it("breaks a loop by model order instead of dropping steps", () => {
    // Each is about something inside the other's assembly.
    const loop: PosedPart[] = [
      { id: "a", name: "A", group: true, depth: 0 },
      { id: "a1", name: "A1", group: false, depth: 1 },
      { id: "b", name: "B", group: true, depth: 0 },
      { id: "b1", name: "B1", group: false, depth: 1 },
    ];
    const order = suggestStepOrder(loop, [
      { id: "x", partIds: ["b", "a1"] },
      { id: "y", partIds: ["a", "b1"] },
    ]);
    expect([...order].sort()).toEqual(["x", "y"]);
  });

  it("leaves fewer than two modelled steps alone", () => {
    expect(
      suggestStepOrder(tree, [
        { id: "a", partIds: null },
        { id: "b", partIds: ["cover"] },
      ]),
    ).toEqual(["a", "b"]);
  });
});

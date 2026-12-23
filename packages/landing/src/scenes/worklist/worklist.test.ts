import { describe, expect, it } from "vitest";
import messages from "../../../../../i18n/en-US.json";
import { finalStateOf } from "../../demo";
import { initialWorklistState, worklistReducer } from "./state";
import { createWorklistScene } from "./worklist-scene";

describe("worklist scene", () => {
  it("turns the brackets into an order and leaves the rest open", () => {
    const final = finalStateOf(createWorklistScene());
    expect(final.open.map((line) => line.id)).toEqual([
      "sheet",
      "frame",
      "paint",
      "hinge",
      "bolts",
    ]);
    expect(final.toast).toBe(false);
  });

  it("announces an order, but not a dismissed line", () => {
    const accepted = worklistReducer(initialWorklistState, {
      type: "accept",
      id: "bracket",
    });
    expect(accepted.toast).toBe(true);
    const dismissed = worklistReducer(accepted, {
      type: "dismiss",
      id: "sheet",
    });
    expect(dismissed.toast).toBe(false);
    expect(dismissed.open).toHaveLength(4);
    expect(worklistReducer(dismissed, { type: "accept", id: "sheet" })).toBe(
      dismissed,
    );
  });

  it("has English copy for every line and kind", () => {
    const copy = messages.landing.demo.worklist;
    for (const line of initialWorklistState.open) {
      expect(copy.items[line.id].why).toBeTruthy();
      expect(copy.kinds[line.kind]).toBeTruthy();
    }
  });
});

import { describe, expect, it } from "vitest";
import messages from "../../../../../i18n/en-US.json";
import { finalStateOf } from "../../demo";
import { manufacturingGuideHref } from "../../sections/manufacturing-section";
import { createPlantScene } from "./plant-scene";
import { CENTER_IDS, initialPlantState, plantReducer } from "./state";

describe("plant scene", () => {
  it("ends with the report in stock, the machine down and its order open", () => {
    const final = finalStateOf(createPlantScene());
    expect(final.done).toBe(42);
    expect(final.inStock).toBe(130);
    expect(final.centers.cnc).toBe("down");
    expect(final.centers.paint).toBe("running");
    expect(final.maintenanceFor).toBe("cnc");
    // The still frame for reduced motion has no toast or highlight left.
    expect(final.toast).toBe(false);
    expect(final.fresh).toBeNull();
  });

  it("never reports more good pieces than the order asks for", () => {
    const state = plantReducer(
      { ...initialPlantState, done: 48 },
      { type: "report", good: 10 },
    );
    expect(state.done).toBe(50);
    expect(state.inStock).toBe(initialPlantState.inStock + 2);
    const again = plantReducer(state, { type: "report", good: 10 });
    expect(again).toBe(state);
  });

  it("keeps the maintenance order when the machine comes back up", () => {
    const down = plantReducer(initialPlantState, {
      type: "machine",
      id: "press",
      state: "down",
    });
    const up = plantReducer(down, {
      type: "machine",
      id: "press",
      state: "running",
    });
    expect(up.maintenanceFor).toBe("press");
    expect(up.centers.press).toBe("running");
  });

  it("has English copy for every work center, state and item", () => {
    const copy = messages.landing.home.manufacturing;
    for (const id of CENTER_IDS) {
      expect(copy.demo.centers.names[id]).toBeTruthy();
    }
    for (const state of ["running", "idle", "down"] as const) {
      expect(copy.demo.centers.states[state]).toBeTruthy();
    }
    for (const item of Object.values(copy.items)) {
      expect(item.title).toBeTruthy();
      expect(item.body).toBeTruthy();
    }
  });

  it("links the guide under the docs, wherever they are published", () => {
    expect(manufacturingGuideHref("/docs")).toBe("/docs/core/manufacturing");
    expect(manufacturingGuideHref("https://example.test/Margaya/docs/")).toBe(
      "https://example.test/Margaya/docs/core/manufacturing",
    );
  });
});

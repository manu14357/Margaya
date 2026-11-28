import { describe, expect, it } from "vitest";
import {
  onPanelChanged,
  onPanelToggled,
  onVersionPicked,
  shownPanel,
} from "./version-panel";

describe("version preview and the side panel", () => {
  it("keeps the docked History panel open beside a preview on wide screens", () => {
    expect(shownPanel(true, undefined, "v1")).toBe("history");
    expect(onVersionPicked(true, "v1")).toEqual({
      panel: "history",
      version: "v1",
    });
    expect(onPanelChanged(true, undefined, "v1")).toEqual({
      panel: undefined,
      version: undefined,
    });
  });

  it("closes the sheet over the page once a version is picked on narrow screens", () => {
    expect(onVersionPicked(false, "v1")).toEqual({
      panel: undefined,
      version: "v1",
    });
    // The preview is then visible: no panel forced open.
    expect(shownPanel(false, undefined, "v1")).toBeUndefined();
    // "Current version" goes back to the list.
    expect(onVersionPicked(false, undefined)).toEqual({
      panel: "history",
      version: undefined,
    });
  });

  it("keeps the preview when the sheet is closed, and reopens History over it", () => {
    expect(onPanelChanged(false, undefined, "v1")).toEqual({
      panel: undefined,
      version: "v1",
    });
    expect(onPanelToggled(false, undefined, "v1")).toEqual({
      panel: "history",
      version: "v1",
    });
    expect(onPanelToggled(false, "history", "v1")).toEqual({
      panel: undefined,
      version: "v1",
    });
    // Another tab leaves the preview.
    expect(onPanelChanged(false, "outline", "v1")).toEqual({
      panel: "outline",
      version: undefined,
    });
  });

  it("toggles the outline when nothing is previewed", () => {
    expect(onPanelToggled(true, undefined, undefined)).toEqual({
      panel: "outline",
      version: undefined,
    });
    expect(onPanelToggled(false, "info", undefined)).toEqual({
      panel: undefined,
      version: undefined,
    });
  });
});

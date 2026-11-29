import { describe, expect, it } from "vitest";
import { inkOf, inkPatch } from "./pens";
import { shapeIconPath, sketchIconPath } from "./shape-icon";
import { shapeChoiceOf, shapeSpec } from "./shapes";
import { isWriteAction, resolveKey, SHORTCUT_SECTIONS } from "./shortcuts";
import {
  applyToolEvent,
  currentShapeChoice,
  DEFAULT_ITEM_STYLE,
  INITIAL_EDITOR_STATE,
  loadPrefs,
  patchStyle,
  pickShape,
  savePrefs,
} from "./store";
import { nextRouting } from "./tools";

// The dock's tools, pens and shapes: the connector, each pen's own ink, the
// rectangle pair and the new shortcuts.

describe("dock tools", () => {
  it("follows A and L with the connector button, and cycles line types", () => {
    const line = applyToolEvent(INITIAL_EDITOR_STATE, {
      type: "pick",
      tool: "line",
      readOnly: false,
    });
    expect(line.connectorTool).toBe("line");
    expect(nextRouting("straight")).toBe("curved");
    expect(nextRouting("curved")).toBe("elbow");
    expect(nextRouting("elbow")).toBe("straight");
  });
});

describe("pens", () => {
  it("keeps one ink per pen, apart from the stroke of shapes", () => {
    const style = { ...DEFAULT_ITEM_STYLE, strokeColor: "#dc2626" };
    expect(inkOf(style, "pen").color).toBe(style.penColor);
    const marked = { ...style, ...inkPatch("marker", { color: "#16a34a" }) };
    expect(inkOf(marked, "marker")).toEqual({
      color: "#16a34a",
      width: style.markerWidth,
    });
    expect(inkOf(marked, "pen").color).toBe(style.penColor);
    expect(marked.strokeColor).toBe("#dc2626");
    expect(inkPatch("highlighter", { width: 8 })).toEqual({
      highlighterWidth: 8,
    });
  });

  it("remembers pens per person, starting from the old shared prefs", () => {
    window.localStorage.clear();
    // Saved before pens had inks, and before prefs were kept per person.
    window.localStorage.setItem(
      "margaya-whiteboard-editor",
      JSON.stringify({ style: { strokeColor: "#2563eb", strokeWidth: 4 } }),
    );
    const migrated = loadPrefs("ana");
    expect(migrated.style).toMatchObject({ penColor: "#2563eb", penWidth: 4 });
    savePrefs(
      {
        ...INITIAL_EDITOR_STATE,
        penStyle: "marker",
        connectorTool: "line",
        style: { ...DEFAULT_ITEM_STYLE, markerColor: "#9333ea" },
      },
      "ana",
    );
    expect(loadPrefs("ana")).toMatchObject({
      penStyle: "marker",
      connectorTool: "line",
      style: { markerColor: "#9333ea" },
    });
    // Someone else on this browser keeps their own choices.
    savePrefs({ ...INITIAL_EDITOR_STATE, penStyle: "highlighter" }, "ben");
    expect(loadPrefs("ana").penStyle).toBe("marker");
    expect(loadPrefs("ben").penStyle).toBe("highlighter");
    window.localStorage.clear();
  });
});

describe("rectangles, sharp and rounded", () => {
  it("sets the corners of the rectangle tool from the pick", () => {
    const sharp = pickShape(INITIAL_EDITOR_STATE, "rectangle", false);
    expect(sharp).toMatchObject({ tool: "rectangle", shapeKind: "rectangle" });
    expect(sharp.style.cornerRadius).toBe(0);
    expect(currentShapeChoice(sharp)).toBe("rectangle");
    const rounded = pickShape(sharp, "roundedRectangle", false);
    expect(rounded.tool).toBe("rectangle");
    expect(rounded.style.cornerRadius).toBeGreaterThan(0);
    expect(currentShapeChoice(rounded)).toBe("roundedRectangle");
    // A rounding chosen in the panel stays, and the button follows it.
    const rounder = patchStyle(rounded, { cornerRadius: 24 });
    expect(
      pickShape(rounder, "roundedRectangle", false).style.cornerRadius,
    ).toBe(24);
    expect(currentShapeChoice(patchStyle(rounder, { cornerRadius: 0 }))).toBe(
      "rectangle",
    );
  });

  it("builds and recognises each of the everyday shapes", () => {
    expect(shapeSpec("rectangle", 12)).toEqual({
      type: "rectangle",
      cornerRadius: 0,
    });
    expect(shapeSpec("roundedRectangle", 12)).toEqual({
      type: "rectangle",
      cornerRadius: 12,
    });
    expect(shapeSpec("roundedRectangle", 0)).toMatchObject({
      type: "rectangle",
    });
    expect(shapeSpec("ellipse")).toEqual({ type: "ellipse" });
    expect(shapeSpec("triangle")).toEqual({ type: "shape", shape: "triangle" });
    expect(shapeChoiceOf({ type: "rectangle", cornerRadius: 0 })).toBe(
      "rectangle",
    );
    expect(shapeChoiceOf({ type: "rectangle", cornerRadius: 8 })).toBe(
      "roundedRectangle",
    );
  });

  it("draws hand-drawn icons with the board's own sketchy renderer", () => {
    const clean = shapeIconPath("triangle");
    const sketchy = sketchIconPath("triangle");
    expect(sketchy.d).not.toBe("");
    expect(sketchy.d).not.toBe(clean);
    // Curves, not the straight edges of the clean outline.
    expect(sketchy.d).toContain("C");
    // The same every time, so the picker does not flicker.
    expect(sketchIconPath("triangle")).toBe(sketchy);
    expect(sketchIconPath("roundedRectangle").d).not.toBe("");
  });
});

describe("new shortcuts", () => {
  const pc = (input: Parameters<typeof resolveKey>[0]) =>
    resolveKey(input, false);

  it("C for connectors, N for notes and Shift+P for the highlighter", () => {
    expect(pc({ key: "c", code: "KeyC" })).toEqual({ kind: "connector" });
    expect(pc({ key: "n", code: "KeyN" })).toEqual({
      kind: "tool",
      tool: "note",
    });
    expect(pc({ key: "P", code: "KeyP", shiftKey: true })).toEqual({
      kind: "pen",
      penStyle: "highlighter",
    });
    // Copy and copy style keep their keys.
    expect(pc({ key: "c", code: "KeyC", ctrlKey: true })).toEqual({
      kind: "command",
      command: "copy",
    });
    expect(pc({ key: "c", code: "KeyC", ctrlKey: true, altKey: true })).toEqual(
      { kind: "command", command: "copyStyle" },
    );
    expect(isWriteAction({ kind: "connector" })).toBe(false);
  });

  it("Alt+0, Alt+1 and Alt+2 zoom to 100%, to fit and to the selection", () => {
    expect(pc({ key: "0", code: "Digit0", altKey: true })).toEqual({
      kind: "command",
      command: "zoomReset",
    });
    expect(pc({ key: "1", code: "Digit1", altKey: true })).toEqual({
      kind: "command",
      command: "zoomFit",
    });
    expect(pc({ key: "2", code: "Digit2", altKey: true })).toEqual({
      kind: "command",
      command: "zoomSelection",
    });
  });

  it("lists the new keys in the shortcuts dialog", () => {
    const rows = SHORTCUT_SECTIONS.flatMap((section) => section.rows);
    const keysOf = (labelKey: string) =>
      rows.find((row) => row.labelKey === labelKey)?.keys;
    expect(keysOf("whiteboardEditor:help.connector")).toEqual([["C"]]);
    expect(keysOf("whiteboardEditor:tools.note")).toEqual([["N"]]);
    expect(keysOf("whiteboardEditor:pens.highlighter")).toEqual([
      ["Shift", "P"],
    ]);
    expect(keysOf("whiteboardEditor:zoom.fit")).toContainEqual(["Alt", "1"]);
  });
});

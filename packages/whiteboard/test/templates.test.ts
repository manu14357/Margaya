import { describe, expect, it } from "vitest";
import type { BoardElement } from "../src/elements.js";
import {
  BOARD_TEMPLATE_IDS,
  isBoardTemplateId,
  TEMPLATE_LABEL_KEYS,
  templateElements,
} from "../src/templates.js";

// The improvement layouts (fishbone, SIPOC, value stream map, 5S area map).
// file.test.ts checks every template for valid, ordered elements; these
// check each layout's shape.

const labelled = (id: Parameters<typeof templateElements>[0]) =>
  templateElements(
    id,
    Object.fromEntries(TEMPLATE_LABEL_KEYS[id].map((key) => [key, `L:${key}`])),
  );

const withText = (elements: BoardElement[], text: string) =>
  elements.filter(
    (element) =>
      ("text" in element && element.text === text) ||
      ("name" in element && element.name === text),
  );

describe("improvement layouts", () => {
  it("are registered after the original eight", () => {
    expect(BOARD_TEMPLATE_IDS.slice(-4)).toEqual([
      "fishbone",
      "sipoc",
      "value-stream-map",
      "5s-area-map",
    ]);
    for (const id of ["fishbone", "sipoc", "value-stream-map", "5s-area-map"])
      expect(isBoardTemplateId(id)).toBe(true);
  });

  it("fishbone has a spine to the problem and six labelled bones", () => {
    const elements = labelled("fishbone");
    const arrows = elements.filter((element) => element.type === "arrow");
    expect(arrows).toHaveLength(1);
    const bones = elements.filter((element) => element.type === "line");
    expect(bones).toHaveLength(6);
    for (const key of [
      "machine",
      "method",
      "material",
      "people",
      "measurement",
      "environment",
    ]) {
      expect(withText(elements, `L:fishbone.${key}`)).toHaveLength(1);
    }
    const [problem] = withText(elements, "L:fishbone.problem");
    const [spine] = arrows;
    // The spine ends at the problem box.
    expect(spine.x + spine.width).toBeLessThanOrEqual(problem.x);
    expect(problem.y).toBeLessThan(spine.y);
    expect(problem.y + problem.height).toBeGreaterThan(spine.y);
    // Three bones above the spine, three below.
    expect(bones.filter((bone) => bone.y < spine.y)).toHaveLength(3);
    expect(bones.filter((bone) => bone.y >= spine.y)).toHaveLength(3);
    expect(
      elements.filter((element) => element.type === "sticky"),
    ).toHaveLength(6);
  });

  it("SIPOC has five frames in order, each holding notes", () => {
    const elements = labelled("sipoc");
    const frames = elements.filter((element) => element.type === "frame");
    expect(frames.map((frame) => frame.type === "frame" && frame.name)).toEqual(
      [
        "L:sipoc.suppliers",
        "L:sipoc.inputs",
        "L:sipoc.process",
        "L:sipoc.outputs",
        "L:sipoc.customers",
      ],
    );
    const xs = frames.map((frame) => frame.x);
    expect([...xs].sort((a, b) => a - b)).toEqual(xs);
    for (const frame of frames) {
      expect(
        elements.filter((element) => element.frameId === frame.id),
      ).toHaveLength(3);
    }
  });

  it("value stream map joins supplier, processes, inventory and customer", () => {
    const elements = labelled("value-stream-map");
    const byId = new Map(elements.map((element) => [element.id, element]));
    const processes = withText(elements, "L:valueStreamMap.process");
    const inventory = withText(elements, "L:valueStreamMap.inventory");
    expect(processes).toHaveLength(4);
    expect(inventory).toHaveLength(3);
    for (const shape of inventory) {
      expect(shape.type === "shape" && shape.shape).toBe("triangle");
    }
    const arrows = elements.filter((element) => element.type === "arrow");
    // 2 information arrows + supplier, 3x2 through inventory, customer.
    expect(arrows).toHaveLength(10);
    for (const arrow of arrows) {
      if (arrow.type !== "arrow") continue;
      expect(byId.has(arrow.startBinding?.elementId ?? "")).toBe(true);
      expect(byId.has(arrow.endBinding?.elementId ?? "")).toBe(true);
      expect(arrow.width + arrow.height).toBeGreaterThan(0);
    }
    const dashed = arrows.filter(
      (arrow) => "strokeStyle" in arrow && arrow.strokeStyle === "dashed",
    );
    expect(dashed).toHaveLength(2);
  });

  it("5S area map has four zones in the area and one note per S", () => {
    const elements = labelled("5s-area-map");
    const [area] = withText(elements, "L:fiveSAreaMap.area");
    expect(area?.type).toBe("frame");
    const zones = withText(elements, "L:fiveSAreaMap.zone");
    expect(zones).toHaveLength(4);
    for (const zone of zones) expect(zone.frameId).toBe(area.id);
    for (const key of [
      "sort",
      "setInOrder",
      "shine",
      "standardize",
      "sustain",
    ]) {
      const [note] = withText(elements, `L:fiveSAreaMap.${key}`);
      expect(note?.type).toBe("sticky");
      expect(note.x).toBeGreaterThanOrEqual(area.x + area.width);
    }
  });
});

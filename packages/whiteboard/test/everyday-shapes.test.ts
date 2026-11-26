import { describe, expect, it } from "vitest";
import { createElement } from "../src/create.js";
import type { BoardElement } from "../src/elements.js";
import { buildElementDrawing } from "../src/render/shapes.js";
import { renderToSvg } from "../src/render/svg.js";
import { parseElement } from "../src/validate.js";

// The everyday shapes of the tool dock (rectangle, rounded rectangle,
// ellipse, diamond and triangle) in their clean and hand-drawn looks, with a
// fill, a styled outline and centred text. They use the existing element
// fields, so boards keep loading on every version.

function everyday(sketch: 0 | 1): BoardElement[] {
  const style = {
    sketch,
    seed: 42,
    fillColor: "#bfdbfe",
    strokeColor: "#dc2626",
    strokeWidth: 4,
    strokeStyle: "dashed" as const,
    text: "Plan",
  };
  return [
    createElement("rectangle", { ...style, cornerRadius: 0 }),
    createElement("rectangle", { ...style, x: 200, cornerRadius: 16 }),
    createElement("ellipse", { ...style, x: 400 }),
    createElement("diamond", { ...style, x: 600 }),
    createElement("shape", { ...style, x: 800, shape: "triangle" }),
  ];
}

const options = {
  theme: "light" as const,
  measure: (text: string) => text.length * 10,
  background: "#ffffff",
};

function outlines(element: BoardElement): string {
  return JSON.stringify(
    buildElementDrawing(element, options).items.filter(
      (item) => item.kind === "path" && item.stroke,
    ),
  );
}

describe("everyday shapes", () => {
  it("draw a clean and a hand-drawn outline that differ", () => {
    const clean = everyday(0);
    const sketchy = everyday(1);
    clean.forEach((element, index) => {
      const other = sketchy[index] as BoardElement;
      expect(outlines(element)).not.toBe(outlines(other));
    });
  });

  it("keep their fill, dashed outline and centred text in SVG", () => {
    for (const sketch of [0, 1] as const) {
      const svg = renderToSvg(everyday(sketch), { theme: "light" });
      expect(svg).not.toMatch(/NaN|Infinity|undefined/);
      expect(svg.match(/>Plan</g)).toHaveLength(5);
      expect(svg).toContain('text-anchor="middle"');
      expect(svg).toContain("#bfdbfe");
      expect(svg).toContain("stroke-dasharray");
    }
  });

  it("round-trip through validation with their corners and look", () => {
    for (const element of [...everyday(0), ...everyday(1)]) {
      const parsed = parseElement(JSON.parse(JSON.stringify(element)));
      expect(parsed).toMatchObject({
        type: element.type,
        sketch: element.sketch,
        textAlign: "center",
        verticalAlign: "middle",
      });
      if (element.type === "rectangle")
        expect(parsed).toMatchObject({ cornerRadius: element.cornerRadius });
    }
  });
});

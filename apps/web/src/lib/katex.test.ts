import katex from "katex";
import { describe, expect, it } from "vitest";
import { renderMath } from "./katex";

describe("renderMath", () => {
  it("typesets inline and display maths", () => {
    const inline = renderMath(katex, "x^2", false);
    expect(inline.status).toBe("ok");
    expect(inline.status === "ok" && inline.html).toContain("katex");
    const display = renderMath(katex, "\\frac{a}{b}", true);
    expect(display.status === "ok" && display.html).toContain("katex-display");
  });

  it("reports source it can't typeset instead of throwing", () => {
    expect(renderMath(katex, "\\frac{a", false)).toEqual({ status: "error" });
  });

  it("never renders links or HTML from the source", () => {
    const result = renderMath(
      katex,
      "\\href{javascript:alert(1)}{x}\\htmlId{a}{b}",
      false,
    );
    const html = result.status === "ok" ? result.html : "";
    // The source only shows as text (and in the TeX annotation).
    expect(html).not.toMatch(/<a[\s>]|href=/);
    expect(html).not.toContain('id="a"');
  });
});

import { describe, expect, it } from "vitest";
import { fitBelowCaret } from "./fit-below-caret";

describe("fitBelowCaret", () => {
  it("stays under the caret when it fits", () => {
    expect(
      fitBelowCaret({ top: 120, bottom: 440 }, { top: 90, bottom: 112 }, 900),
    ).toEqual({ shift: 0, maxHeight: 772 });
  });

  it("flips above the caret near the bottom of the screen", () => {
    // Caret at 700-722, list 320px tall from 730: 162px below, 684 above.
    const fit = fitBelowCaret(
      { top: 730, bottom: 1050 },
      { top: 700, bottom: 722 },
      900,
    );
    expect(fit.shift).toBe(700 - 8 - 320 - 730);
    expect(730 + fit.shift + 320).toBeLessThanOrEqual(700);
  });

  it("stays below and scrolls when below still has more room", () => {
    expect(
      fitBelowCaret({ top: 330, bottom: 830 }, { top: 300, bottom: 322 }, 700),
    ).toEqual({ shift: 0, maxHeight: 362 });
  });

  it("shrinks to the room above when neither side fits", () => {
    const fit = fitBelowCaret(
      { top: 610, bottom: 1210 },
      { top: 580, bottom: 602 },
      700,
    );
    expect(fit.maxHeight).toBe(564);
    expect(610 + fit.shift).toBe(8);
  });
});

import { describe, expect, it } from "vitest";
import { emptyRow, needsAction, rowInput } from "./fmea-row";

describe("FMEA rows", () => {
  it("sends trimmed texts, and none for empty ones", () => {
    expect(
      rowInput({
        ...emptyRow(),
        failureMode: "  Bore too large ",
        effect: "  ",
        cause: " Worn tool",
      }),
    ).toMatchObject({
      failureMode: "Bore too large",
      effect: null,
      cause: "Worn tool",
      severity: 5,
      revisedSeverity: null,
    });
  });

  it("asks for action on a high RPN or a high severity", () => {
    expect(needsAction(5, 199)).toBe(false);
    expect(needsAction(5, 200)).toBe(true);
    expect(needsAction(9, 9)).toBe(true);
  });
});

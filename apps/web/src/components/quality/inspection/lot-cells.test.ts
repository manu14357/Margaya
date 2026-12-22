import { describe, expect, it } from "vitest";
import { readingResult } from "./inspection-labels";
import { cellKey, emptyPassFailCells, readingOf, toNumber } from "./lot-cells";

const number = {
  kind: "number" as const,
  lowerLimit: 9.9,
  upperLimit: 10.1,
  acceptedChoices: [],
};
const choice = {
  kind: "choice" as const,
  lowerLimit: null,
  upperLimit: null,
  acceptedChoices: ["OK", "Minor"],
};

describe("lot cells", () => {
  it("keys a cell by characteristic and sample", () => {
    expect(cellKey("c1", 3)).toBe("c1|3");
  });

  it("reads typed numbers, with a comma too", () => {
    expect(toNumber("")).toBeNull();
    expect(toNumber("  ")).toBeNull();
    expect(toNumber("9,95")).toBe(9.95);
    expect(toNumber("10.2")).toBe(10.2);
    expect(Number.isNaN(toNumber("abc"))).toBe(true);
  });

  it("turns a cell's text into a reading; empty clears it", () => {
    expect(readingOf("number", "10")).toEqual({
      numberValue: 10,
      result: null,
      choiceValue: null,
    });
    expect(readingOf("number", "")).toEqual({
      numberValue: null,
      result: null,
      choiceValue: null,
    });
    expect(readingOf("pass_fail", "fail").result).toBe("fail");
    expect(readingOf("pass_fail", "maybe").result).toBeNull();
    expect(readingOf("choice", " OK ").choiceValue).toBe("OK");
    expect(readingOf("choice", "").choiceValue).toBeNull();
  });

  it("judges a reading the way the API does", () => {
    expect(readingResult(number, readingOf("number", "10"))).toBe("pass");
    expect(readingResult(number, readingOf("number", "10.1"))).toBe("pass");
    expect(readingResult(number, readingOf("number", "10.2"))).toBe("fail");
    expect(readingResult(number, readingOf("number", "9,8"))).toBe("fail");
    expect(readingResult(number, readingOf("number", ""))).toBeNull();
    expect(readingResult(choice, readingOf("choice", "Minor"))).toBe("pass");
    expect(readingResult(choice, readingOf("choice", "Major"))).toBe("fail");
    expect(
      readingResult(
        { ...choice, kind: "pass_fail" },
        readingOf("pass_fail", "pass"),
      ),
    ).toBe("pass");
  });
});

describe("emptyPassFailCells", () => {
  it("lists only pass/fail cells without a result, on every sample", () => {
    const values = new Map([
      [cellKey("crack", 1), "pass"],
      [cellKey("crack", 3), "fail"],
    ]);
    expect(
      emptyPassFailCells(
        [
          { id: "dia", kind: "number", samples: 3 },
          { id: "crack", kind: "pass_fail", samples: 4 },
          { id: "finish", kind: "choice", samples: 2 },
        ],
        (key) => values.get(key) ?? "",
      ),
    ).toEqual([cellKey("crack", 2), cellKey("crack", 4)]);
  });
});

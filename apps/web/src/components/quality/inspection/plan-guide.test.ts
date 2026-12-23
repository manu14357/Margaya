import { describe, expect, it } from "vitest";
import { cleanParameters } from "./plan-guide";

describe("cleanParameters", () => {
  it("trims the rows and drops the empty ones", () => {
    expect(
      cleanParameters([
        { name: " CMM program ", value: " SHAFT_V2 " },
        { name: "", value: "" },
        { name: "Temperature", value: "" },
      ]),
    ).toEqual({
      rows: [
        { name: "CMM program", value: "SHAFT_V2" },
        { name: "Temperature", value: "" },
      ],
      problem: null,
    });
  });

  it("needs a name for every value", () => {
    expect(cleanParameters([{ name: " ", value: "20" }]).problem).toBe(
      "quality:plans.problems.parameterName",
    );
  });

  it("needs different names, ignoring case", () => {
    expect(
      cleanParameters([
        { name: "Program", value: "A" },
        { name: "program", value: "B" },
      ]).problem,
    ).toBe("quality:plans.problems.parameterNames");
  });
});

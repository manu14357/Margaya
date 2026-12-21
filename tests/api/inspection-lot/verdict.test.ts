import { describe, expect, it } from "vitest";
import {
  characteristicSamples,
  lotVerdict,
  mayReview,
  readingResult,
} from "../../../apps/api/src/inspection-lot/verdict";

const numberRule = {
  kind: "number" as const,
  lowerLimit: 9.9,
  upperLimit: 10.1,
  acceptedChoices: [],
};

describe("readingResult", () => {
  it("numbers pass inside inclusive limits", () => {
    expect(readingResult(numberRule, { numberValue: 10 })).toBe("pass");
    expect(readingResult(numberRule, { numberValue: 9.9 })).toBe("pass");
    expect(readingResult(numberRule, { numberValue: 10.1 })).toBe("pass");
    expect(readingResult(numberRule, { numberValue: 10.11 })).toBe("fail");
    expect(readingResult(numberRule, { numberValue: 9.8 })).toBe("fail");
  });

  it("a one-sided limit checks only that side", () => {
    const rule = { ...numberRule, lowerLimit: null };
    expect(readingResult(rule, { numberValue: -100 })).toBe("pass");
    expect(readingResult(rule, { numberValue: 11 })).toBe("fail");
  });

  it("no value is no result", () => {
    expect(readingResult(numberRule, {})).toBeNull();
    expect(readingResult(numberRule, { numberValue: Number.NaN })).toBeNull();
  });

  it("pass/fail takes the answer", () => {
    const rule = { ...numberRule, kind: "pass_fail" as const };
    expect(readingResult(rule, { result: "fail" })).toBe("fail");
    expect(readingResult(rule, {})).toBeNull();
  });

  it("choice passes on an accepted choice", () => {
    const rule = {
      kind: "choice" as const,
      lowerLimit: null,
      upperLimit: null,
      acceptedChoices: ["OK", "Minor"],
    };
    expect(readingResult(rule, { choiceValue: "Minor" })).toBe("pass");
    expect(readingResult(rule, { choiceValue: "Scratch" })).toBe("fail");
    expect(readingResult(rule, { choiceValue: "  " })).toBeNull();
  });
});

describe("characteristicSamples", () => {
  const rules = [
    { id: "a", frequency: "every_lot" as const, frequencyN: null },
    { id: "b", frequency: "first_piece" as const, frequencyN: null },
    { id: "c", frequency: "every_nth_lot" as const, frequencyN: 3 },
  ];

  it("every lot takes the sample, first piece one", () => {
    expect(characteristicSamples(rules, 8, 1)).toEqual({ a: 8, b: 1, c: 8 });
  });

  it("every Nth lot checks lots 1, N+1, 2N+1", () => {
    expect(characteristicSamples(rules, 8, 2)).toEqual({ a: 8, b: 1 });
    expect(characteristicSamples(rules, 8, 3)).toEqual({ a: 8, b: 1 });
    expect(characteristicSamples(rules, 8, 4)).toEqual({ a: 8, b: 1, c: 8 });
  });
});

describe("lotVerdict", () => {
  const rules = [
    { id: "dia", critical: false },
    { id: "crack", critical: true },
  ];
  const samples = { dia: 3, crack: 2 };
  const cells = (
    dia: ("pass" | "fail" | null)[],
    crack: ("pass" | "fail" | null)[],
  ) => [
    ...dia.map((result, index) => ({
      characteristicId: "dia",
      sampleIndex: index + 1,
      result,
    })),
    ...crack.map((result, index) => ({
      characteristicId: "crack",
      sampleIndex: index + 1,
      result,
    })),
  ];

  it("undecided while readings are missing", () => {
    const verdict = lotVerdict({
      rules,
      samples,
      results: cells(["pass", null], ["pass"]),
      rejectNumber: 2,
    });
    expect(verdict.complete).toBe(false);
    expect(verdict.suggestion).toBeNull();
  });

  it("accepts when complete and under the reject number", () => {
    const verdict = lotVerdict({
      rules,
      samples,
      results: cells(["pass", "fail", "pass"], ["pass", "pass"]),
      rejectNumber: 2,
    });
    expect(verdict).toMatchObject({
      complete: true,
      suggestion: "accepted",
      rejectedBy: [],
    });
  });

  it("rejects at the reject number, even before the lot is complete", () => {
    const verdict = lotVerdict({
      rules,
      samples,
      results: cells(["fail", "fail"], []),
      rejectNumber: 2,
    });
    expect(verdict.suggestion).toBe("rejected");
    expect(verdict.rejectedBy).toEqual(["dia"]);
  });

  it("a critical characteristic rejects on one failure", () => {
    const verdict = lotVerdict({
      rules,
      samples,
      results: cells(["pass", "pass", "pass"], ["fail", "pass"]),
      rejectNumber: 5,
    });
    expect(verdict.rejectedBy).toEqual(["crack"]);
  });

  it("ignores characteristics and samples outside the lot", () => {
    const verdict = lotVerdict({
      rules,
      samples: { dia: 1 },
      results: [
        { characteristicId: "dia", sampleIndex: 1, result: "pass" },
        { characteristicId: "dia", sampleIndex: 2, result: "fail" },
        { characteristicId: "crack", sampleIndex: 1, result: "fail" },
      ],
      rejectNumber: 1,
    });
    expect(verdict.suggestion).toBe("accepted");
    expect(verdict.tallies).toEqual([
      { id: "dia", samples: 1, recorded: 1, failed: 0 },
    ]);
  });
});

describe("mayReview", () => {
  it("refuses whoever recorded or decided", () => {
    expect(mayReview("u1", { decidedBy: "u1" }, [])).toBe(false);
    expect(mayReview("u2", { decidedBy: "u1" }, ["u3", "u2"])).toBe(false);
    expect(mayReview("u4", { decidedBy: "u1" }, ["u3", null])).toBe(true);
  });
});

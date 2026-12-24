import { describe, expect, it, vi } from "vitest";
import { citedIds } from "../../apps/api/src/ai-plant/ask";
import { groundedPoints } from "../../apps/api/src/ai-plant/facts";
import { checkedStep } from "../../apps/api/src/ai-plant/instruction-draft";
import { scrubNames } from "../../apps/api/src/ai-plant/names";
import { rankCases } from "../../apps/api/src/ai-plant/ncr";
import {
  duration,
  numbersIn,
  sameLinks,
  sameNumbers,
  unknownNumbers,
} from "../../apps/api/src/ai-plant/numbers";
import { runsOf } from "../../apps/api/src/ai-plant/spc-words";

vi.mock("../../apps/api/src/database", () => ({ default: {} }));

// The pure checks between a model's answer and the person who reads it.

describe("numbers", () => {
  it("reads one number however it is written", () => {
    expect(numbersIn("2,50 mm, 2.5 mm, 007")).toEqual(["2.5", "2.5", "7"]);
    expect(numbersIn("१२.५ und ２")).toEqual(["12.5", "2"]);
    expect(numbersIn("1.234.567,8")).toEqual(["1234567.8"]);
    // One, or a thousand: kept apart from both.
    expect(numbersIn("1.000")).toEqual(["1.000"]);
  });

  it("knows a number with or without its thousands mark", () => {
    const known = new Set(numbersIn("1026 pieces, 2.5 mm"));
    for (const text of [
      "1026",
      "1,026",
      "1.026",
      "1 026",
      "1\u202f026",
      "1’026",
    ])
      expect(unknownNumbers(text, known), text).toEqual([]);
    expect(unknownNumbers("1,027 of 2,5", known)).toEqual(["1.027"]);
    // Two numbers side by side stay two.
    expect(unknownNumbers("12 200", new Set(["12", "200"]))).toEqual([]);
  });

  it("reads a day the same in every spelling", () => {
    const known = new Set(numbersIn("Opened: 2026-12-04"));
    for (const text of [
      "04.12.2026",
      "4.12.26",
      "04/12/2026",
      "4. Dezember 2026",
    ])
      expect(unknownNumbers(text, known), text).toEqual([]);
    expect(unknownNumbers("05.12.2026", known)).toEqual(["5"]);
    expect(sameNumbers("until 2026-12-04", "bis 04.12.2026")).toBe(true);
  });

  it("writes minutes the way the page does", () => {
    expect([0, 45, 60, 1026].map(duration)).toEqual([
      "0 min",
      "45 min",
      "1 h",
      "17 h 6 min",
    ]);
  });

  it("compares texts by their numbers, not their order", () => {
    expect(sameNumbers("5 of 10", "von 10 sind 5 gut")).toBe(true);
    expect(sameNumbers("12.5 Nm", "15 Nm")).toBe(false);
    expect(sameNumbers("5 and 5", "5")).toBe(false);
    expect(unknownNumbers("9 or 5, 9", new Set(["5"]))).toEqual(["9"]);
  });

  it("sees a lost or changed link", () => {
    expect(sameLinks("[a](https://x.test/1)", "siehe https://x.test/1")).toBe(
      true,
    );
    expect(sameLinks("https://x.test/1", "https://x.test/2")).toBe(false);
  });
});

describe("scrubNames", () => {
  const names = ["Rosa Lindt", "Al Mark", "José"];
  it("takes out whole names in any case and capitalised parts", () => {
    expect(scrubNames("rosa lindt and Rosa, @José said", names)).toBe(
      "[a colleague] and [a colleague], [a colleague] said",
    );
  });
  it("leaves words that only hold a name", () => {
    expect(scrubNames("mark the part, Marking tool, Al alloy", names)).toBe(
      "mark the part, Marking tool, Al alloy",
    );
    expect(scrubNames("Plain", [])).toBe("Plain");
  });
});

describe("rankCases", () => {
  it("puts more alike first and drops a type alone", () => {
    const ranked = rankCases(
      [
        { id: "type", reasons: ["type"] },
        { id: "supplier", reasons: ["supplier"] },
        { id: "far", reasons: ["text"] },
        { id: "near", reasons: ["text"] },
        { id: "item", reasons: ["item", "text"] },
      ],
      ["near", "item", "far"],
    );
    expect(ranked.map(({ id }) => id)).toEqual([
      "item",
      "near",
      "far",
      "supplier",
    ]);
  });
});

describe("runsOf", () => {
  const points = (pattern: string) =>
    [...pattern].map((mark) => ({
      signal: mark === "r" ? ("run" as const) : null,
    }));
  it("starts a run where the shift began, seven points before the signal", () => {
    expect(runsOf(points("..........rrr."))).toEqual([{ from: 3, to: 12 }]);
    expect(runsOf(points("....rr....r"))).toEqual([
      { from: 0, to: 5 },
      { from: 3, to: 10 },
    ]);
    expect(runsOf(points("..."))).toEqual([]);
  });
});

describe("citedIds", () => {
  it("knows a block by its number alone, unless two end the same", () => {
    const sent = new Set(["order:MO-4", "ncr:QI-1", "plan:7", "order:7"]);
    expect(citedIds(sent, ["MO-4", "[order:MO-4]", " ncr:QI-1 "])).toEqual([
      "order:MO-4",
      "ncr:QI-1",
    ]);
    expect(citedIds(sent, ["7", "MO-9", "O-4", ""])).toEqual([]);
  });
});

describe("groundedPoints", () => {
  it("takes fact numbers out of the text and reads them in brackets", () => {
    const { summary, points } = groundedPoints(
      {
        summary: "Down 5 minutes. [1][2]",
        points: [{ text: "Down 5 minutes [1, 2].", facts: ["[1]"] }],
        next: [],
      },
      [{ id: "1", text: "Down for 5 minutes" }],
    );
    expect(summary).toEqual({ text: "Down 5 minutes.", unsure: false });
    expect(points).toEqual([
      { text: "Down 5 minutes.", facts: ["1"], unsure: false },
    ]);
  });

  it("keeps points that name a fact and marks strange numbers", () => {
    const point = (text: string, facts: string[]) => ({ text, facts });
    expect(
      groundedPoints(
        {
          summary: "71% of 100%",
          points: [
            point("Down 5 minutes", ["fact:1", "1", "7"]),
            point("Nothing to back it", ["7"]),
            point("  ", ["1"]),
          ],
          next: [point("Wait 30 minutes", ["1"])],
        },
        [{ id: "1", text: "Down for 5 minutes, 71% of 100%" }],
      ),
    ).toEqual({
      summary: { text: "71% of 100%", unsure: false },
      points: [{ text: "Down 5 minutes", facts: ["1"], unsure: false }],
      next: [{ text: "Wait 30 minutes", facts: ["1"], unsure: true }],
    });
  });
});

describe("checkedStep", () => {
  const sources = { ids: new Set(["text"]), known: new Set(["5", "10"]) };
  const raw = {
    title: " Check \n it ",
    content: "",
    checkKind: "number" as const,
    checkLabel: "Size",
    min: "10",
    max: "5",
    unit: "mm",
    options: [],
    source: "text",
    photo: null,
    confidence: "high" as const,
  };
  it("drops crossed limits and fields the kind has no use for", () => {
    expect(checkedStep(raw, sources, 0)).toMatchObject({
      title: "Check it",
      min: null,
      max: null,
    });
    expect(
      checkedStep(
        { ...raw, checkKind: "list", options: ["a", "a "] },
        sources,
        0,
      ),
    ).toMatchObject({ checkKind: "text", options: [], unit: null });
    expect(checkedStep({ ...raw, title: " " }, sources, 0)).toBeNull();
  });
});

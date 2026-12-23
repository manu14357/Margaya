import { describe, expect, it } from "vitest";
import { maskMoney, scrubText } from "../../../apps/api/src/ai-people/scrub";
import {
  ideaLines,
  resolveIdeaGroups,
} from "../../../apps/api/src/ai-people/suggestions";

const NAMES = ["Mia Maker", "mia@plant.example", "Mark Stone", "E-1042", "Bo"];

describe("scrubText", () => {
  it("takes out whole names, name parts, addresses and employee numbers", () => {
    const text = scrubText(
      "mia maker and Mark asked (mia@plant.example, +49 170 1234567, badge E-1042).",
      NAMES,
    );
    expect(text).not.toMatch(/mia|mark|1042|170/i);
    expect(text).toContain("[name]");
    expect(text).toContain("[phone]");
  });

  it("keeps ordinary words that look like a name", () => {
    expect(scrubText("Please mark the bins at the marker wall", NAMES)).toBe(
      "Please mark the bins at the marker wall",
    );
  });

  it("works for names in other scripts and with regex characters", () => {
    expect(scrubText("Спросите Олену Коваль.", ["Олену Коваль"])).toBe(
      "Спросите [name].",
    );
    expect(scrubText("Ask A.(B)+ now", ["A.(B)+"])).toBe("Ask [name] now");
  });

  it("leaves nothing the gateway would put back", () => {
    expect(scrubText("Mail zoe@else.example", [])).toBe("Mail [email]");
  });
});

describe("maskMoney", () => {
  it("masks amounts and keeps other numbers", () => {
    expect(
      maskMoney("Pump €1,250.00, seal 40 EUR, 3 bolts M8, 12 bar, ₹ 900"),
    ).toBe("Pump [amount], seal [amount], 3 bolts M8, 12 bar, [amount]");
  });
});

describe("idea groups", () => {
  const ideas = [
    { id: "b", title: "Zebra lines", body: "Mia Maker wants\nfloor paint" },
    { id: "a", title: "Better lights", body: null },
    { id: "c", title: "More light", body: "at press 4" },
  ];

  it("lists ideas by title, without names", () => {
    const { refs, text } = ideaLines(ideas, NAMES);
    expect([...refs.values()]).toEqual(["a", "c", "b"]);
    expect(text.split("\n")).toEqual([
      "I1 Better lights",
      "I2 More light: at press 4",
      "I3 Zebra lines: [name] wants floor paint",
    ]);
  });

  it("keeps known ideas once and only groups of two or more", () => {
    const { refs } = ideaLines(ideas, []);
    const groups = resolveIdeaGroups(
      {
        groups: [
          {
            title: "Light",
            summary: "s",
            ideas: ["I1", "i2", "I9"],
            sure: true,
          },
          { title: "Again", summary: "s", ideas: ["I1", "I3"], sure: true },
        ],
      },
      refs,
    );
    expect(groups).toEqual([
      { title: "Light", summary: "s", ideaIds: ["a", "c"], sure: true },
    ]);
  });

  it("refuses an answer of another shape", () => {
    expect(() => resolveIdeaGroups({ groups: "no" }, new Map())).toThrow(
      /expected format/,
    );
  });
});

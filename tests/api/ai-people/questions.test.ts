import { describe, expect, it } from "vitest";
import { resolveQuestions } from "../../../apps/api/src/ai-people/training";

const sources = [
  {
    title: "Forklift rules",
    text: "Always **look behind** you before you reverse.\nTop speed is 10 km/h.",
  },
];
const question = (extra: object = {}) => ({
  kind: "single",
  prompt: "What do you do before you reverse?",
  options: ["Sound the horn", "Look behind you", "Nothing"],
  right: [1],
  quote: "Always look behind you before you reverse.",
  source: "S1",
  sure: true,
  ...extra,
});
const read = (questions: object[], existing: string[] = []) =>
  resolveQuestions(
    { questions },
    { sources, existing, count: 5, shuffle: (list) => [...list].reverse() },
  );

describe("resolveQuestions", () => {
  it("keeps the right option right after shuffling and finds the quote", () => {
    const [one] = read([question()]);
    expect(one).toMatchObject({
      options: [
        { id: "o1", text: "Nothing" },
        { id: "o2", text: "Look behind you" },
        { id: "o3", text: "Sound the horn" },
      ],
      correct: ["o2"],
      quote: "Always look behind you before you reverse.",
      sourceTitle: "Forklift rules",
      sure: true,
    });
  });

  it("marks a question whose proof is not in the text", () => {
    const [one] = read([question({ quote: "Top speed is 25 km/h." })]);
    expect(one).toMatchObject({ quote: null, sourceTitle: null, sure: false });
  });

  it("reads true or false from the index", () => {
    const [yes, no] = read([
      question({ kind: "true_false", options: [], right: [0], prompt: "A" }),
      question({ kind: "true_false", options: [], right: [1], prompt: "B" }),
    ]);
    expect(yes).toMatchObject({ options: [], correct: ["true"] });
    expect(no?.correct).toEqual(["false"]);
  });

  it("drops what a quiz can't save and what it already asks", () => {
    expect(
      read(
        [
          question({ right: [] }),
          question({ right: [7], prompt: "x" }),
          question({ right: [0, 1], prompt: "y" }),
          question({ options: ["Same", " same "], right: [0], prompt: "z" }),
          question({ prompt: " " }),
          question(),
        ],
        ["what do you do before you  reverse?"],
      ),
    ).toEqual([]);
  });

  it("gives at most the number asked for", () => {
    const many = Array.from({ length: 9 }, (_, i) =>
      question({ prompt: `Question ${i}` }),
    );
    expect(read(many)).toHaveLength(5);
  });
});

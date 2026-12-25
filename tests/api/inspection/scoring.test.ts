import { describe, expect, it } from "vitest";
import {
  EMPTY_ANSWER,
  mergeAnswer,
  sameAnswer,
} from "../../../apps/api/src/inspection/answers";
import {
  normalizeSections,
  sectionsDiffer,
} from "../../../apps/api/src/inspection/definition";
import {
  completionBlockers,
  itemState,
  runProgress,
  scoreRun,
} from "../../../apps/api/src/inspection/scoring";
import type {
  InspectionAnswerValues,
  InspectionItem,
} from "../../../apps/api/src/inspection/types";

function item(overrides: Partial<InspectionItem>): InspectionItem {
  return {
    id: "i",
    kind: "pass_fail",
    label: "Item",
    help: null,
    required: false,
    photoOnFail: false,
    critical: false,
    weight: 1,
    min: null,
    max: null,
    unit: null,
    ...overrides,
  };
}

const answer = (
  values: Partial<InspectionAnswerValues>,
): InspectionAnswerValues => ({ ...EMPTY_ANSWER, ...values });

describe("inspection scoring", () => {
  const brakes = item({ id: "brakes", weight: 3 });
  const horn = item({ id: "horn", weight: 1 });
  const forks = item({ id: "forks", critical: true });
  const pressure = item({ id: "pressure", kind: "number", min: 80, max: 120 });
  const notes = item({ id: "notes", kind: "text" });
  const sections = [
    { id: "s", title: "", items: [brakes, horn, forks, pressure, notes] },
  ];

  it("weights passed items over passed and failed ones, leaving N/A out", () => {
    const result = scoreRun(
      sections,
      new Map([
        ["brakes", answer({ result: "pass" })],
        ["horn", answer({ result: "fail" })],
        ["forks", answer({ result: "na" })],
        ["pressure", answer({ numberValue: 100 })],
      ]),
      70,
    );
    // passed 3 + 1 (pressure) of 3 + 1 + 1
    expect(result.score).toBe(80);
    expect(result.outcome).toBe("pass");
    expect(result.failedItemIds).toEqual(["horn"]);
  });

  it("fails below the pass mark, and on any failure at the default of 100", () => {
    const answers = new Map([
      ["brakes", answer({ result: "pass" })],
      ["horn", answer({ result: "fail" })],
    ]);
    expect(scoreRun(sections, answers, 100).outcome).toBe("fail");
    expect(scoreRun(sections, answers, 75).outcome).toBe("pass");
  });

  it("fails the whole inspection on a critical failure whatever the score", () => {
    const result = scoreRun(
      sections,
      new Map([
        ["brakes", answer({ result: "pass" })],
        ["horn", answer({ result: "pass" })],
        ["forks", answer({ result: "fail" })],
      ]),
      0,
    );
    expect(result.criticalFailed).toBe(true);
    expect(result.outcome).toBe("fail");
  });

  it("fails a number outside its limits and passes one on the edge", () => {
    expect(itemState(pressure, answer({ numberValue: 79.9 }))).toBe("fail");
    expect(itemState(pressure, answer({ numberValue: 121 }))).toBe("fail");
    expect(itemState(pressure, answer({ numberValue: 80 }))).toBe("pass");
    expect(itemState(pressure, answer({ numberValue: 120 }))).toBe("pass");
    expect(itemState(pressure, answer({ result: "na" }))).toBe("na");
    expect(itemState(pressure, answer({}))).toBe("unanswered");
  });

  it("has no score when nothing graded was answered", () => {
    const result = scoreRun(sections, new Map(), 100);
    expect(result.score).toBeNull();
    expect(result.outcome).toBe("pass");
  });

  it("blocks completion on required items and photos missing on failures", () => {
    const required = item({ id: "req", required: true });
    const photo = item({ id: "photo", photoOnFail: true });
    const shot = item({ id: "shot", kind: "photo", required: true });
    const list = [{ id: "s", title: "", items: [required, photo, shot] }];
    expect(
      completionBlockers(
        list,
        new Map([["photo", answer({ result: "fail" })]]),
      ),
    ).toEqual([
      { itemId: "req", reason: "required" },
      { itemId: "photo", reason: "photo_required" },
      { itemId: "shot", reason: "required" },
    ]);
    expect(
      completionBlockers(
        list,
        new Map([
          ["req", answer({ result: "na" })],
          ["photo", answer({ result: "fail", photoIds: ["a1"] })],
          ["shot", answer({ photoIds: ["a2"] })],
        ]),
      ),
    ).toEqual([]);
    expect(
      runProgress(list, new Map([["req", answer({ result: "pass" })]])),
    ).toEqual({ answered: 1, total: 3 });
  });
});

describe("an inspection of optional items", () => {
  const list = [
    { id: "s", title: "", items: [item({ id: "a" }), item({ id: "b" })] },
  ];

  it("can't be completed until one item is answered", () => {
    expect(completionBlockers(list, new Map())).toEqual([
      { itemId: "a", reason: "required" },
      { itemId: "b", reason: "required" },
    ]);
    expect(
      completionBlockers(list, new Map([["b", answer({ result: "na" })]])),
    ).toEqual([]);
  });
});

describe("inspection answers", () => {
  const pressure = item({ id: "p", kind: "number", min: 1, max: 2 });

  it("keeps omitted fields and lets a value and N/A replace each other", () => {
    const first = mergeAnswer(pressure, undefined, { numberValue: 5 });
    expect(first.numberValue).toBe(5);
    const na = mergeAnswer(pressure, first, { result: "na" });
    expect(na).toMatchObject({ result: "na", numberValue: null });
    const back = mergeAnswer(pressure, na, { numberValue: 1.5, comment: "ok" });
    expect(back).toMatchObject({
      result: null,
      numberValue: 1.5,
      comment: "ok",
    });
    expect(sameAnswer(back, mergeAnswer(pressure, back, {}))).toBe(true);
  });

  it("refuses fields that do not apply to the item's kind", () => {
    expect(() => mergeAnswer(pressure, undefined, { result: "pass" })).toThrow(
      /result can only be na/,
    );
    expect(() =>
      mergeAnswer(item({ kind: "text" }), undefined, { result: "fail" }),
    ).toThrow(/does not apply/);
    expect(() =>
      mergeAnswer(item({}), undefined, { textValue: "hello" }),
    ).toThrow(/does not apply/);
  });
});

describe("checklist definitions", () => {
  it("fills ids and defaults and clears options that do not apply", () => {
    const [section] = normalizeSections([
      {
        title: "Visual",
        items: [
          {
            kind: "text",
            label: "Notes",
            critical: true,
            photoOnFail: true,
            weight: 5,
            min: 1,
          },
          { id: "tyres", kind: "number", label: "Tyre", min: 1, max: 2 },
        ],
      },
    ]);
    expect(section?.id).toBeTruthy();
    expect(section?.items[0]).toMatchObject({
      critical: false,
      photoOnFail: false,
      weight: 0,
      min: null,
      required: false,
    });
    expect(section?.items[1]).toMatchObject({ id: "tyres", weight: 1, min: 1 });
  });

  it("rejects duplicate ids, inverted limits and empty checklists", () => {
    expect(() =>
      normalizeSections([
        {
          items: [
            { id: "a", kind: "pass_fail", label: "A" },
            { id: "a", kind: "pass_fail", label: "B" },
          ],
        },
      ]),
    ).toThrow(/Duplicate/);
    expect(() =>
      normalizeSections([
        { items: [{ kind: "number", label: "N", min: 5, max: 1 }] },
      ]),
    ).toThrow(/minimum is above/);
    expect(() => normalizeSections([{ items: [] }])).toThrow(/at least one/);
  });

  it("compares definitions regardless of key order", () => {
    const a = normalizeSections([
      { id: "s", items: [{ id: "x", kind: "pass_fail", label: "X" }] },
    ]);
    // jsonb hands keys back in its own order.
    const reorder = (value: unknown): unknown =>
      Array.isArray(value)
        ? value.map(reorder)
        : value && typeof value === "object"
          ? Object.fromEntries(
              Object.entries(value)
                .reverse()
                .map(([key, inner]) => [key, reorder(inner)]),
            )
          : value;
    expect(sectionsDiffer(a, structuredClone(a))).toBe(false);
    expect(sectionsDiffer(a, reorder(a) as typeof a)).toBe(false);
    const relabelled = structuredClone(a);
    if (relabelled[0]?.items[0]) relabelled[0].items[0].label = "Y";
    expect(sectionsDiffer(a, relabelled)).toBe(true);
  });
});

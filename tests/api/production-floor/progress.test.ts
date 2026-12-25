import { describe, expect, it } from "vitest";
import { ranksFor } from "../../../apps/api/src/production-floor/dispatch";
import {
  completedPieces,
  judgeAnswer,
  lastOperations,
  openSteps,
  overCompletionProblem,
  type ProgressOperation,
  passedOn,
  scrappedPast,
  shortBy,
  targetReached,
} from "../../../apps/api/src/production-floor/progress";
import { floorLink } from "../../../apps/api/src/production-floor/scan";

const operation = (
  id: string,
  values: Partial<ProgressOperation> = {},
): ProgressOperation => ({
  id,
  status: "ready",
  targetQuantity: "10",
  goodQuantity: "0",
  scrappedQuantity: "0",
  reworkOfId: null,
  ...values,
});
const after = (operationId: string, ...before: string[]) =>
  before.map((dependsOnId) => ({ operationId, dependsOnId }));

describe("finished pieces", () => {
  const links = [...after("weld", "cut"), ...after("paint", "cut")];

  it("counts what every last operation has passed", () => {
    const operations = [
      operation("cut", { goodQuantity: "10" }),
      operation("weld", { goodQuantity: "8" }),
      operation("paint", { goodQuantity: "5" }),
    ];
    expect(lastOperations(operations, links).map(({ id }) => id)).toEqual([
      "weld",
      "paint",
    ]);
    expect(completedPieces(operations, links)).toBe("5");
  });

  it("looks past a cancelled last operation", () => {
    const operations = [
      operation("cut", { goodQuantity: "10" }),
      operation("weld", { goodQuantity: "8" }),
      operation("paint", { status: "cancelled" }),
    ];
    expect(completedPieces(operations, links)).toBe("8");
  });

  it("adds redone pieces to the operation they were sent back from", () => {
    const operations = [
      operation("weld", { goodQuantity: "7" }),
      operation("again", {
        goodQuantity: "3",
        targetQuantity: "3",
        reworkOfId: "weld",
      }),
    ];
    expect(completedPieces(operations, [])).toBe("10");
    expect(shortBy(operations, operations[0] as ProgressOperation, "10")).toBe(
      "0",
    );
  });

  it("has nothing finished without operations", () => {
    expect(completedPieces([], [])).toBe("0");
  });
});

describe("an operation's target", () => {
  it("doesn't miss pieces of the allowance", () => {
    const cut = operation("cut", { targetQuantity: "12", goodQuantity: "10" });
    expect(shortBy([cut], cut, "10")).toBe("0");
    // Two pieces of the allowance are still unaccounted for.
    expect(targetReached([cut], cut, "10")).toBe(false);
    const rest = { ...cut, scrappedQuantity: "2" };
    expect(targetReached([rest], rest, "10")).toBe(true);
  });

  it("is short when too many were scrapped", () => {
    const cut = operation("cut", {
      goodQuantity: "8",
      scrappedQuantity: "2",
    });
    expect(shortBy([cut], cut, "10")).toBe("2");
    expect(targetReached([cut], cut, "10")).toBe(false);
  });
});

describe("more than planned", () => {
  const settings = {
    overCompletionTolerancePct: "10",
    overCompletionWithin: "warn" as const,
  };
  const check = (good: string, within: "warn" | "silent" = "warn") =>
    overCompletionProblem(
      { good, target: "10", operationId: "cut" },
      { ...settings, overCompletionWithin: within },
    )?.severity ?? null;

  it("warns within the tolerance and refuses beyond it", () => {
    expect(check("10")).toBeNull();
    expect(check("11")).toBe("warn");
    expect(check("11", "silent")).toBeNull();
    expect(check("11.000001")).toBe("block");
  });
});

describe("a step's answer", () => {
  const number = {
    kind: "number" as const,
    min: "9.95",
    max: "10.05",
    options: [],
  };

  it("passes inside the limits, the limits themselves too", () => {
    expect(judgeAnswer(number, { value: "9.95" })).toBe(true);
    expect(judgeAnswer(number, { value: 10.05 })).toBe(true);
    expect(judgeAnswer(number, { value: "10.051" })).toBe(false);
    expect(judgeAnswer(number, { value: "abc" })).toBe("invalid");
    expect(judgeAnswer(number, { value: 1e21 })).toBe("invalid");
  });

  it("takes only what fits the step", () => {
    const rule = { min: null, max: null, options: ["A", "B"] };
    expect(judgeAnswer({ kind: "list", ...rule }, { value: "A" })).toBeNull();
    expect(judgeAnswer({ kind: "list", ...rule }, { value: "C" })).toBe(
      "invalid",
    );
    expect(judgeAnswer({ kind: "text", ...rule }, { value: " " })).toBe(
      "invalid",
    );
    expect(judgeAnswer({ kind: "photo", ...rule }, {})).toBe("invalid");
    expect(judgeAnswer({ kind: "pass_fail", ...rule }, { value: false })).toBe(
      false,
    );
    expect(judgeAnswer({ kind: "pass_fail", ...rule }, { value: "yes" })).toBe(
      "invalid",
    );
  });

  it("keeps a failed unit open, but not one that was scrapped", () => {
    const steps = [
      {
        stepId: "s1",
        required: true,
        answers: [
          { lotId: "a", passed: true },
          { lotId: "b", passed: false },
        ],
      },
      { stepId: "s2", required: true, answers: [] },
      { stepId: "s3", required: false, answers: [] },
    ];
    expect(openSteps(steps)).toEqual({ missing: ["s2"], failed: ["s1"] });
    expect(openSteps(steps, new Set(["b"]))).toEqual({
      missing: ["s2"],
      failed: [],
    });
  });
});

describe("a place in the queue", () => {
  type Card = { id: string; rank: number | null };
  const apply = (queue: Card[], ranks: Map<string, number>) =>
    queue
      .map((card, index) => ({
        id: card.id,
        rank: ranks.get(card.id) ?? card.rank,
        index,
      }))
      .sort(
        (a, b) =>
          (a.rank ?? Number.POSITIVE_INFINITY) -
            (b.rank ?? Number.POSITIVE_INFINITY) || a.index - b.index,
      )
      .map(({ id }) => id);
  const move = (
    queue: Card[],
    id: string,
    position: Parameters<typeof ranksFor>[2],
  ) => apply(queue, ranksFor(queue, id, position) ?? new Map());

  const plain: Card[] = ["a", "b", "c", "d"].map((id) => ({ id, rank: null }));

  it("lands where it was dropped, among cards nobody ranked", () => {
    expect(move(plain, "d", { after: "b" })).toEqual(["a", "b", "d", "c"]);
    expect(move(plain, "a", { before: "d" })).toEqual(["b", "c", "a", "d"]);
    expect(move(plain, "c", "first")).toEqual(["c", "a", "b", "d"]);
    expect(move(plain, "a", "last")).toEqual(["b", "c", "d", "a"]);
  });

  it("ranks only the cards above it", () => {
    expect([...(ranksFor(plain, "c", "first") ?? [])].length).toBe(1);
    expect(
      [...(ranksFor(plain, "d", { after: "a" }) ?? new Map()).keys()].sort(),
    ).toEqual(["a", "d"]);
  });

  it("makes room when two ranks leave none", () => {
    const next = 1 + Number.EPSILON;
    const tight: Card[] = [
      { id: "a", rank: 1 },
      { id: "b", rank: next },
      { id: "c", rank: 5 },
    ];
    expect(move(tight, "c", { after: "a" })).toEqual(["a", "c", "b"]);
  });

  it("refuses a neighbour that is not in the queue", () => {
    expect(ranksFor(plain, "a", { after: "elsewhere" })).toBeNull();
  });
});

describe("a label's link", () => {
  it("names a unit, an operation or an order, and nothing else", () => {
    expect(floorLink("production/floor/units/l1?tab=x")).toEqual({ lot: "l1" });
    expect(floorLink("lots/lot/l1")).toEqual({ lot: "l1" });
    expect(floorLink("production/floor/operations/o1")).toEqual({
      operation: "o1",
    });
    expect(floorLink("production/orders/w1")).toEqual({ order: "w1" });
    expect(floorLink("inventory/stock")).toBeNull();
  });
});

describe("where scrapped pieces were lost", () => {
  const links = [...after("weld", "cut"), ...after("paint", "weld")];
  const operations = [
    operation("cut", { scrappedQuantity: "3" }),
    operation("weld", { scrappedQuantity: "2" }),
    operation("again", { reworkOfId: "weld", scrappedQuantity: "1" }),
    operation("paint", { scrappedQuantity: "0.5" }),
  ];

  it("counts the pieces that got as far as the operation", () => {
    expect(scrappedPast(operations, links, "cut")).toBe("6.5");
    expect(scrappedPast(operations, links, "weld")).toBe("3.5");
    expect(scrappedPast(operations, links, "paint")).toBe("0.5");
    // Material of the whole order, or of an operation that is gone.
    expect(scrappedPast(operations, links, null)).toBe("6.5");
    expect(scrappedPast(operations, links, "deleted")).toBe("6.5");
  });
});

describe("what came from the operations before", () => {
  const links = [...after("join", "cut"), ...after("join", "bend")];
  const join = operation("join");
  const from = (
    cut: Partial<ProgressOperation>,
    bend: Partial<ProgressOperation>,
  ) =>
    passedOn(
      [operation("cut", cut), operation("bend", bend), join],
      links,
      join,
    );

  it("is the fewest of them, once all are done", () => {
    const done = { status: "done" as const };
    expect(
      from({ ...done, goodQuantity: "8" }, { ...done, goodQuantity: "10" }),
    ).toBe("8");
    expect(from({ ...done, goodQuantity: "8" }, { goodQuantity: "3" })).toBe(
      null,
    );
    // Nothing was reported there: nobody knows how many came.
    expect(from({ ...done, goodQuantity: "8" }, done)).toBe(null);
    expect(from({ ...done, goodQuantity: "8" }, { status: "cancelled" })).toBe(
      "8",
    );
  });

  it("doesn't ask at the first operation or at redone work", () => {
    const cut = operation("cut", { status: "done", goodQuantity: "8" });
    expect(passedOn([cut, join], links, cut)).toBe(null);
    const again = operation("join", { reworkOfId: "cut" });
    expect(passedOn([cut, again], links, again)).toBe(null);
  });
});

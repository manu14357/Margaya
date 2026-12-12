import { describe, expect, it } from "vitest";
import {
  backFrom,
  type EngineCenter,
  type EngineInput,
  type EngineOperation,
  type EngineOrder,
  type EnginePerson,
  plan,
  type Span,
} from "../../../apps/api/src/schedule/engine";

// Monday 6 July 2026, 08:00 UTC. Hours count from its midnight: h(8) is now,
// h(24 + 8) is Tuesday 08:00.
const MIDNIGHT = Date.parse("2026-07-06T00:00:00Z");
const HOUR = 3_600_000;
const h = (hours: number) => MIDNIGHT + hours * HOUR;
const hoursOf = (at: number | null | undefined) =>
  at === null || at === undefined ? null : (at - MIDNIGHT) / HOUR;
const isoOf = (hours: number) => new Date(h(hours)).toISOString();
const span = (start: number, end: number): Span => ({
  start: h(start),
  end: h(end),
});
/** 08:00 to 16:00 from Monday on, weekends off. */
const days = (count = 60, from = 8, to = 16): Span[] =>
  Array.from({ length: count }, (_, day) => day)
    .filter((day) => day % 7 < 5)
    .map((day) => span(day * 24 + from, day * 24 + to));

const center = (
  id: string,
  overrides: Partial<EngineCenter> = {},
): EngineCenter => ({
  id,
  windows: days(),
  closures: [],
  busy: [],
  staffed: false,
  ...overrides,
});

let created = 0;
const operation = (
  id: string,
  work: number,
  overrides: Partial<EngineOperation> = {},
): EngineOperation => ({
  id,
  position: ++created,
  centerIds: ["A"],
  work: work * HOUR,
  running: false,
  startedAt: null,
  dependsOn: [],
  materialAt: null,
  pinnedStart: null,
  needBy: null,
  assigneeId: null,
  ...overrides,
});
const order = (
  id: string,
  operations: EngineOperation[],
  overrides: Partial<EngineOrder> = {},
): EngineOrder => ({
  id,
  deadline: "soft",
  dueAt: null,
  priority: 2,
  createdAt: ++created,
  notBefore: null,
  doneAt: null,
  operations,
  ...overrides,
});
const run = (orders: EngineOrder[], overrides: Partial<EngineInput> = {}) => {
  const result = plan({
    now: h(8),
    horizon: h(60 * 24),
    orders,
    centers: [center("A"), center("B")],
    people: [],
    fallback: days(),
    ...overrides,
  });
  const op = (id: string) => result.operations.get(id);
  return {
    ...result,
    op,
    at: (id: string) => [hoursOf(op(id)?.start), hoursOf(op(id)?.end)],
    bars: (id: string) =>
      op(id)?.bars.map((bar) => [
        hoursOf(bar.start),
        hoursOf(bar.end),
        bar.personId,
      ]),
    late: (id: string) => result.orders.get(id)?.late,
  };
};

describe("placing work", () => {
  it("starts now and pauses where the work center is closed", () => {
    const made = run([order("o", [operation("a", 12)])]);
    expect(made.at("a")).toEqual([8, 36]);
    expect(made.bars("a")).toEqual([
      [8, 16, null],
      [32, 36, null],
    ]);
    expect(made.op("a")?.delay).toBeNull();
  });

  it("does one operation at a time, in the order of the deadlines", () => {
    const made = run([
      order("none", [operation("n", 2)], { deadline: "none", priority: 0 }),
      order("later", [operation("l", 2)], { dueAt: h(72) }),
      order("sooner", [operation("s", 2)], { dueAt: h(48) }),
      order("urgent", [operation("u", 2)], { dueAt: h(96), priority: 0 }),
      order("hard", [operation("d", 2)], { deadline: "hard", dueAt: h(200) }),
      order("asap", [operation("x", 2)], { deadline: "asap" }),
    ]);
    const ids = ["x", "d", "u", "s", "l", "n"];
    expect(ids.map((id) => made.at(id)[0])).toEqual([8, 10, 12, 14, 32, 34]);
    expect(ids.map((id) => made.op(id)?.rank)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("says who is ahead in the queue", () => {
    const made = run([
      order("o1", [operation("a", 3)], { priority: 0 }),
      order("o2", [operation("b", 1)], { priority: 1 }),
      order("o3", [operation("c", 1)]),
    ]);
    expect(made.op("c")?.delay).toEqual({
      code: "queued_behind",
      params: {
        workCenterId: "A",
        count: "2",
        operationId: "b",
        workOrderId: "o2",
        until: isoOf(12),
      },
    });
  });

  it("uses a gap only when all of the work fits before the next one", () => {
    const steps = [
      operation("b", 3, { centerIds: ["B"] }),
      operation("first", 1, { centerIds: ["B"] }),
      operation("second", 2, { dependsOn: ["first"] }),
    ];
    const made = run([
      order("o1", steps, { priority: 0 }),
      order("long", [operation("l", 5)], { priority: 1 }),
      order("short", [operation("s", 3)]),
    ]);
    expect(made.at("second")).toEqual([12, 14]);
    // Five hours don't fit before 12; three do.
    expect(made.at("l")).toEqual([14, 35]);
    expect(made.at("s")).toEqual([8, 11]);
  });

  it("runs parallel steps side by side and the next one after both", () => {
    const made = run([
      order("o", [
        operation("a", 2),
        operation("b", 3, { centerIds: ["B"] }),
        operation("c", 1, { dependsOn: ["a", "b"] }),
      ]),
    ]);
    expect(made.at("a")).toEqual([8, 10]);
    expect(made.at("b")).toEqual([8, 11]);
    expect(made.at("c")).toEqual([11, 12]);
    expect(made.op("c")?.delay).toMatchObject({
      code: "waits_for_operation",
      params: { operationId: "b", workOrderId: "o" },
    });
  });

  it("takes the work center that finishes first", () => {
    const either = { centerIds: ["A", "B"] };
    const made = run([
      order("o1", [operation("a", 4)], { priority: 0 }),
      order("o2", [operation("b", 2, either)]),
      order("o3", [operation("c", 1, either)]),
      order("o4", [operation("d", 3, either)]),
    ]);
    expect(made.op("b")?.centerId).toBe("B");
    expect(made.op("c")?.centerId).toBe("B");
    expect(made.at("d")).toEqual([11, 14]);
    expect(made.op("d")?.centerId).toBe("B");
  });

  it("plans work without a work center in the site's hours, taking no one's place", () => {
    const loose = { centerIds: [] };
    const made = run([
      order("o", [operation("a", 9, loose)]),
      order("p", [operation("b", 9, loose)]),
    ]);
    expect(made.at("a")).toEqual([8, 33]);
    expect(made.at("b")).toEqual([8, 33]);
    expect(made.op("a")).toMatchObject({
      centerId: null,
      rank: null,
      delay: { code: "no_work_center" },
    });
  });

  it("puts work without any time at the moment it is ready", () => {
    const made = run([
      order("o", [
        operation("a", 2),
        operation("check", 0, { dependsOn: ["a"] }),
        operation("c", 1, { dependsOn: ["check"] }),
      ]),
    ]);
    expect(made.at("check")).toEqual([10, 10]);
    expect(made.bars("check")).toEqual([]);
    expect(made.at("c")).toEqual([10, 11]);
  });

  it("waits for a part made by another order, which then goes first", () => {
    const made = run([
      order("parent", [operation("p", 1, { dependsOn: ["child"] })], {
        priority: 0,
      }),
      order("between", [operation("x", 1)], { priority: 1 }),
      order("part", [operation("child", 2)], { priority: 3 }),
    ]);
    expect(made.at("child")).toEqual([8, 10]);
    expect(made.at("p")).toEqual([10, 11]);
    expect(made.op("p")?.delay?.params).toMatchObject({ workOrderId: "part" });
    expect(made.at("x")).toEqual([11, 12]);
  });

  it("ends when operations wait for each other in a circle", () => {
    const made = run([
      order("o", [
        operation("a", 1, { dependsOn: ["b"] }),
        operation("b", 1, { dependsOn: ["a"] }),
      ]),
    ]);
    expect(made.op("a")?.end).not.toBeNull();
    expect(made.op("b")?.end).not.toBeNull();
  });

  it("starts no sooner than the start date people gave", () => {
    const made = run([order("o", [operation("a", 1)], { notBefore: h(48) })]);
    expect(made.at("a")).toEqual([56, 57]);
    expect(made.op("a")?.delay?.code).toBe("start_date");
  });

  it("leaves out what doesn't fit before the horizon, and all after it", () => {
    const made = run(
      [
        order("o", [
          operation("a", 20),
          operation("b", 1, { centerIds: ["B"], dependsOn: ["a"] }),
        ]),
        order("p", [operation("c", 2)]),
      ],
      { horizon: h(40) },
    );
    expect(made.op("a")).toMatchObject({
      start: null,
      end: null,
      delay: { code: "beyond_horizon" },
    });
    expect(made.op("b")).toMatchObject({
      end: null,
      delay: { code: "waits_for_operation", params: { operationId: "a" } },
    });
    expect(made.orders.get("o")).toEqual({
      start: null,
      end: null,
      late: false,
    });
    expect(made.at("c")).toEqual([8, 10]);
  });

  it("steps around work of other sites on a shared work center", () => {
    const made = run([order("o", [operation("a", 3)])], {
      centers: [center("A", { busy: [span(9, 12)] })],
    });
    expect(made.at("a")).toEqual([12, 15]);
    expect(made.op("a")?.delay?.params).toEqual({
      workCenterId: "A",
      count: "1",
      until: isoOf(12),
    });
  });

  it("crosses a night shift and a weekend", () => {
    const nights = [span(22, 30), span(46, 54), span(7 * 24 - 2, 7 * 24 + 6)];
    const made = run([order("o", [operation("a", 18)])], {
      centers: [center("A", { windows: nights })],
    });
    expect(made.bars("a")).toEqual([
      [22, 30, null],
      [46, 54, null],
      [166, 168, null],
    ]);
    expect(made.op("a")?.delay?.code).toBe("closed");
  });
});

describe("work that has begun", () => {
  it("goes on first, for as long as it still takes", () => {
    const made = run([
      order("urgent", [operation("u", 1)], { deadline: "asap", priority: 0 }),
      order("o", [
        operation("r", 2, { running: true, startedAt: h(7) }),
        operation("next", 1, { dependsOn: ["r"] }),
      ]),
    ]);
    expect(made.at("r")).toEqual([8, 10]);
    expect(made.op("r")?.rank).toBe(1);
    expect(made.at("u")).toEqual([10, 11]);
    expect(made.at("next")).toEqual([11, 12]);
  });

  it("overlaps when two run at one work center; the next waits for both", () => {
    const made = run([
      order("o1", [operation("a", 2, { running: true, startedAt: h(6) })]),
      order("o2", [operation("b", 3, { running: true, startedAt: h(7) })]),
      order("o3", [operation("c", 1)], { deadline: "asap" }),
    ]);
    expect(made.at("a")).toEqual([8, 10]);
    expect(made.at("b")).toEqual([8, 11]);
    expect(made.at("c")).toEqual([11, 12]);
  });

  it("then what was put down, in the order it was started", () => {
    const made = run([
      order("new", [operation("n", 1)], { deadline: "asap" }),
      order("late", [operation("l", 1, { startedAt: h(7) })]),
      order("early", [operation("e", 1, { startedAt: h(6) })]),
    ]);
    expect(made.at("e")).toEqual([8, 9]);
    expect(made.at("l")).toEqual([9, 10]);
    expect(made.at("n")).toEqual([10, 11]);
  });

  it("goes on even when its earlier step was never finished", () => {
    const made = run([
      order("o", [
        operation("before", 4, { centerIds: ["B"] }),
        operation("r", 1, {
          running: true,
          startedAt: h(7),
          dependsOn: ["before"],
        }),
      ]),
    ]);
    expect(made.at("r")).toEqual([8, 9]);
    expect(made.at("before")).toEqual([8, 12]);
  });
});

describe("pins", () => {
  it("keeps the place and plans the rest around it", () => {
    const made = run([
      order("asap", [operation("big", 6)], { deadline: "asap" }),
      order("small", [operation("s", 2)], { priority: 1 }),
      order("pinned", [operation("p", 2, { pinnedStart: h(10) })], {
        deadline: "none",
      }),
    ]);
    expect(made.at("p")).toEqual([10, 12]);
    expect(made.op("p")?.delay?.code).toBe("pinned");
    expect(made.at("big")).toEqual([12, 34]);
    expect(made.at("s")).toEqual([8, 10]);
  });

  it("moves on when the step before it ends later, and gives its place back", () => {
    const made = run([
      order("o", [
        operation("before", 5, { centerIds: ["B"] }),
        operation("p", 1, { pinnedStart: h(9), dependsOn: ["before"] }),
      ]),
      order("q", [operation("x", 4)], { priority: 3 }),
    ]);
    expect(made.at("p")).toEqual([13, 14]);
    expect(made.op("p")?.delay?.code).toBe("waits_for_operation");
    expect(made.at("x")).toEqual([8, 12]);
  });

  it("starts a pin in the past now", () => {
    const made = run([
      order("o", [operation("p", 1, { pinnedStart: h(2) })]),
      order("x", [operation("a", 1)], { deadline: "asap" }),
    ]);
    expect(made.at("p")).toEqual([8, 9]);
    expect(made.at("a")).toEqual([9, 10]);
  });
});

describe("maintenance", () => {
  const down = (start: number, end: number) => ({
    ...span(start, end),
    orderId: "m1",
  });

  it("closes the work center and pauses what runs into it", () => {
    const centers = [center("A", { closures: [down(10, 12)] })];
    const made = run(
      [order("o", [operation("a", 3)]), order("p", [operation("b", 1)])],
      { centers },
    );
    expect(made.bars("a")).toEqual([
      [8, 10, null],
      [12, 13, null],
    ]);
    expect(made.at("b")).toEqual([13, 14]);
  });

  it("is the reason when work has to wait for it", () => {
    const made = run([order("o", [operation("a", 1)])], {
      centers: [center("A", { closures: [down(7, 12)] })],
    });
    expect(made.at("a")).toEqual([12, 13]);
    expect(made.op("a")?.delay).toEqual({
      code: "maintenance",
      params: {
        workCenterId: "A",
        maintenanceOrderId: "m1",
        until: isoOf(12),
      },
    });
  });

  it("without an end sends work elsewhere, or nowhere", () => {
    const centers = [
      center("A", { closures: [down(7, 60 * 24)] }),
      center("B"),
    ];
    const made = run(
      [
        order("o", [operation("stuck", 1)]),
        order("p", [operation("free", 1, { centerIds: ["A", "B"] })]),
      ],
      { centers },
    );
    expect(made.op("stuck")).toMatchObject({
      end: null,
      delay: { code: "maintenance" },
    });
    expect(made.op("free")?.centerId).toBe("B");
  });
});

describe("people", () => {
  const person = (
    id: string,
    hours: Span[],
    at: Record<string, Span[]> = {},
  ): EnginePerson => ({ id, hours, at: new Map(Object.entries(at)) });
  const only = (...ids: string[]) => ({
    needed: () => true,
    has: (id: string) => ids.includes(id),
  });

  it("plans only the hours somebody is put there", () => {
    const made = run([order("o", [operation("a", 5)])], {
      centers: [center("A", { staffed: true })],
      people: [
        person("ann", [], { A: [span(10, 13)] }),
        person("bob", [], { A: [span(34, 40)] }),
      ],
    });
    expect(made.bars("a")).toEqual([
      [10, 13, "ann"],
      [34, 36, "bob"],
    ]);
    expect(made.op("a")?.delay?.code).toBe("no_operator");
  });

  it("has no place for work nobody is put there for", () => {
    const made = run([order("o", [operation("a", 5)])], {
      centers: [center("A", { staffed: true })],
      people: [person("ann", [], { A: [span(10, 13)] })],
    });
    expect(made.op("a")).toMatchObject({
      end: null,
      delay: { code: "no_operator" },
    });
  });

  it("asks for somebody with the skill, in one place at a time", () => {
    const skill = only("ann");
    const made = run(
      [
        order("o", [operation("a", 2, { skill })], { priority: 0 }),
        order("p", [operation("b", 2, { skill, centerIds: ["B"] })]),
        order("q", [operation("c", 1, { centerIds: ["B"] })], { priority: 3 }),
      ],
      { people: [person("ann", days()), person("bob", days())] },
    );
    expect(made.bars("a")).toEqual([[8, 10, "ann"]]);
    expect(made.bars("b")).toEqual([[10, 12, "ann"]]);
    expect(made.op("b")?.delay?.code).toBe("no_operator");
    // Work that needs no skill needs nobody.
    expect(made.bars("c")).toEqual([[8, 9, null]]);
  });

  it("prefers who it is given to, and hands over at the end of a shift", () => {
    const skill = only("ann", "bob", "cem");
    const made = run(
      [order("o", [operation("a", 6, { skill, assigneeId: "cem" })])],
      {
        people: [
          person("ann", days()),
          person("bob", [span(8, 12)]),
          person("cem", [span(8, 11)]),
        ],
      },
    );
    expect(made.bars("a")).toEqual([
      [8, 11, "cem"],
      [11, 14, "ann"],
    ]);
  });

  it("looks at the skill on the day of the work", () => {
    const skill = {
      needed: () => true,
      has: (_person: string, _center: string, at: number) => at >= h(24),
    };
    const made = run([order("o", [operation("a", 1, { skill })])], {
      people: [person("ann", days())],
    });
    expect(made.at("a")).toEqual([32, 33]);
  });

  it("says when nobody has the skill at all", () => {
    const made = run([order("o", [operation("a", 1, { skill: only() })])], {
      people: [person("ann", days())],
    });
    expect(made.op("a")).toMatchObject({
      end: null,
      delay: { code: "no_operator" },
    });
  });
});

describe("material", () => {
  it("holds an operation back when the plan waits for it", () => {
    const made = run([order("o", [operation("a", 1, { materialAt: h(33) })])]);
    expect(made.at("a")).toEqual([33, 34]);
    expect(made.op("a")?.delay).toEqual({
      code: "waits_for_material",
      params: { until: isoOf(33) },
    });
  });
});

describe("targets and lateness", () => {
  it("works need-by times back from the due date in open hours", () => {
    const made = run([
      order(
        "o",
        [
          operation("a", 2),
          operation("b", 4, { dependsOn: ["a"] }),
          operation("c", 6, { dependsOn: ["b"] }),
        ],
        { dueAt: h(48) },
      ),
    ]);
    expect(hoursOf(made.op("c")?.needBy)).toBe(48);
    expect(hoursOf(made.op("b")?.needBy)).toBe(34);
    expect(hoursOf(made.op("a")?.needBy)).toBe(14);
    expect(made.late("o")).toBe(false);
  });

  it("works back from a target a person set", () => {
    const made = run([
      order("o", [
        operation("a", 2),
        operation("b", 2, { dependsOn: ["a"], needBy: h(36) }),
      ]),
    ]);
    expect(hoursOf(made.op("b")?.needBy)).toBe(36);
    expect(hoursOf(made.op("a")?.needBy)).toBe(34);
  });

  it("passes a target on to the order that makes the part", () => {
    const made = run([
      order("parent", [operation("p", 2, { dependsOn: ["child"] })], {
        dueAt: h(40),
      }),
      order("part", [operation("child", 1)], { dueAt: h(400) }),
    ]);
    expect(hoursOf(made.op("child")?.needBy)).toBe(38);
  });

  it("is late when it ends after the due day, unless the date doesn't count", () => {
    const made = run([
      order("late", [operation("l", 20)], { dueAt: h(48) }),
      order("free", [operation("f", 20, { centerIds: ["B"] })], {
        dueAt: h(48),
        deadline: "none",
      }),
    ]);
    expect(made.late("late")).toBe(true);
    expect(made.op("l")?.delay?.code).toBe("too_little_time");
    expect(made.late("free")).toBe(false);
    expect(made.op("f")?.needBy).toBeNull();
  });

  it("ends an order with its last finished work when nothing is left", () => {
    const made = run([order("o", [], { doneAt: h(7), dueAt: h(24) })]);
    expect(made.orders.get("o")).toEqual({
      start: null,
      end: h(7),
      late: false,
    });
  });
});

describe("what if", () => {
  it("puts one order before all that has not begun", () => {
    const orders = [
      order("o1", [operation("a", 4)], { deadline: "asap" }),
      order("o2", [operation("b", 2)], { deadline: "none" }),
      order("o3", [operation("r", 1, { running: true, startedAt: h(7) })]),
    ];
    expect(run(orders).at("b")).toEqual([13, 15]);
    const asked = run(orders, { first: "o2" });
    expect(asked.at("b")).toEqual([9, 11]);
    expect(asked.at("a")).toEqual([11, 15]);
  });
});

describe("backFrom", () => {
  it("steps back over closed time and past the first window", () => {
    const open = [span(8, 16), span(32, 40)];
    expect(hoursOf(backFrom(open, h(36), 2 * HOUR))).toBe(34);
    expect(hoursOf(backFrom(open, h(36), 6 * HOUR))).toBe(14);
    expect(hoursOf(backFrom(open, h(48), 8 * HOUR))).toBe(32);
    expect(hoursOf(backFrom(open, h(36), 14 * HOUR))).toBe(6);
    expect(hoursOf(backFrom([], h(36), 2 * HOUR))).toBe(34);
  });
});

describe("a big shop", () => {
  const big = (orders: number, people = false): EngineInput => {
    let seed = 7;
    const random = (max: number) => {
      seed = (seed * 48_271) % 2_147_483_647;
      return seed % max;
    };
    const windows = Array.from({ length: 365 }, (_, day) => day)
      .filter((day) => day % 7 < 5)
      .flatMap((day) => [
        span(day * 24 + 6, day * 24 + 10),
        span(day * 24 + 10.5, day * 24 + 14),
        span(day * 24 + 14, day * 24 + 22),
      ]);
    return {
      now: h(8),
      horizon: h(365 * 24),
      centers: Array.from({ length: 25 }, (_, index) =>
        center(`c${index}`, {
          windows,
          closures: index % 5 === 0 ? [{ ...span(80, 120), orderId: "m" }] : [],
        }),
      ),
      fallback: days(365),
      people: people
        ? Array.from({ length: 40 }, (_, index) => ({
            id: `p${String(index).padStart(2, "0")}`,
            hours: days(365, index % 2 ? 6 : 14, index % 2 ? 14 : 22),
            at: new Map(),
          }))
        : [],
      orders: Array.from({ length: orders }, (_, index) => {
        const id = `o${String(index).padStart(4, "0")}`;
        const steps = Array.from({ length: 8 }, (_, step) => {
          const begun = index < 10 && step === 0;
          return operation(`${id}-${step}`, (random(40) + 1) / 8, {
            position: step,
            dependsOn: step ? [`${id}-${step - 1}`] : [],
            centerIds:
              random(3) === 0
                ? [`c${random(25)}`, `c${random(25)}`]
                : [`c${random(25)}`],
            running: begun,
            startedAt: begun ? h(7) : null,
            pinnedStart: random(50) === 0 ? h(30 + random(60)) : null,
            skill:
              people && random(2) === 0
                ? {
                    needed: () => true,
                    has: (person) => Number(person.slice(1)) % 4 < 2,
                  }
                : undefined,
          });
        });
        return order(id, steps, {
          createdAt: index,
          priority: random(4),
          dueAt: random(5) ? h(24 * (random(60) + 2)) : null,
        });
      }),
    };
  };

  /** Everything has a place, nothing overlaps and no one is in two places. */
  const check = (input: EngineInput) => {
    const result = plan(input);
    const places = new Map<string, Span[]>();
    const add = (key: string, { start, end }: Span) =>
      places.set(key, [...(places.get(key) ?? []), { start, end }]);
    const wrong: string[] = [];
    for (const one of input.orders) {
      for (const { id, dependsOn, running, work } of one.operations) {
        const row = result.operations.get(id);
        if (!row || row.start === null || row.end === null) {
          wrong.push(`${id} has no place`);
          continue;
        }
        if (running || !row.centerId) continue;
        const done = row.bars.reduce(
          (sum, bar) => sum + bar.end - bar.start,
          0,
        );
        if (done !== work) wrong.push(`${id} does ${done} of ${work}`);
        for (const before of dependsOn) {
          const end = result.operations.get(before)?.end ?? 0;
          if (end > row.start) wrong.push(`${id} starts before ${before} ends`);
        }
        add(`center ${row.centerId}`, { start: row.start, end: row.end });
        for (const bar of row.bars) {
          if (bar.personId) add(`person ${bar.personId}`, bar);
        }
      }
    }
    for (const [key, spans] of places) {
      spans.sort((a, b) => a.start - b.start);
      spans.forEach((one, index) => {
        if (index > 0 && one.start < (spans[index - 1] as Span).end) {
          wrong.push(`${key} twice at ${hoursOf(one.start)}`);
        }
      });
    }
    expect(wrong).toEqual([]);
  };

  it("plans 2,000 operations well under a second, and nothing twice", () => {
    const input = big(250);
    const started = performance.now();
    plan(input);
    const took = performance.now() - started;
    console.log(`2,000 operations: ${Math.round(took)} ms`);
    expect(took).toBeLessThan(1000);
    check(input);
  });

  it("does so with people too", () => {
    const input = big(250, true);
    const started = performance.now();
    plan(input);
    const took = performance.now() - started;
    console.log(`2,000 operations with people: ${Math.round(took)} ms`);
    expect(took).toBeLessThan(1500);
    check(input);
  });

  it("gives the same plan whatever order the rows came in", () => {
    const input = big(60, true);
    const shuffled = {
      ...input,
      orders: [...input.orders].reverse().map((one) => ({
        ...one,
        operations: [...one.operations].reverse(),
      })),
      centers: [...input.centers].reverse(),
      people: [...input.people].reverse(),
    };
    const sorted = (result: ReturnType<typeof plan>) =>
      [...result.operations].sort(([a], [b]) => (a < b ? -1 : 1));
    expect(sorted(plan(shuffled))).toEqual(sorted(plan(input)));
  });
});

import { describe, expect, it, vi } from "vitest";

vi.mock("../../../apps/api/src/database", () => ({ default: {} }));

import { mondayOf } from "../../../apps/api/src/schedule/capacity";
import {
  closedBy,
  closedByMachine,
} from "../../../apps/api/src/schedule/closures";
import {
  LONGEST_WAIT_MS,
  QUIET_MS,
  waitFor,
} from "../../../apps/api/src/schedule/debounce";
import { materialGaps } from "../../../apps/api/src/schedule/material";
import {
  firstHours,
  withoutLast,
} from "../../../apps/api/src/schedule/people-hours";
import { remainingWork } from "../../../apps/api/src/schedule/remaining";
import { staffingWarnings } from "../../../apps/api/src/schedule/staffing-rules";
import { bySupply, linkParts } from "../../../apps/api/src/schedule/supply";

// The small rules that turn records into the engine's facts.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

describe("what is left of an operation", () => {
  const base = {
    setupMinutes: 30,
    runMinutes: 6,
    piecesLeft: 10,
    hasPieces: false,
    lastReportAt: null,
    time: [],
  };
  it("is everything before it starts", () => {
    expect(remainingWork(base)).toEqual({ setup: 30 * MINUTE, run: HOUR });
  });
  it("takes setup time off the setup, and drops it once work began", () => {
    const setup = { start: 0, end: 20 * MINUTE, setup: true };
    expect(remainingWork({ ...base, time: [setup] }).setup).toBe(10 * MINUTE);
    const work = { start: 20 * MINUTE, end: 26 * MINUTE, setup: false };
    expect(remainingWork({ ...base, time: [setup, work] })).toEqual({
      setup: 0,
      run: 54 * MINUTE,
    });
  });
  it("counts two people side by side once, and only since the last report", () => {
    const time = [
      { start: 0, end: 60 * MINUTE, setup: false },
      { start: 30 * MINUTE, end: 60 * MINUTE, setup: false },
    ];
    expect(remainingWork({ ...base, time }).run).toBe(6 * MINUTE);
    const reported = {
      ...base,
      time,
      hasPieces: true,
      piecesLeft: 4,
      lastReportAt: 48 * MINUTE,
    };
    expect(remainingWork(reported).run).toBe(12 * MINUTE);
  });
  it("never says a piece is free while one is missing", () => {
    const time = [{ start: 0, end: 10 * HOUR, setup: false }];
    expect(remainingWork({ ...base, time }).run).toBe(6 * MINUTE);
    expect(remainingWork({ ...base, time, piecesLeft: 0 }).run).toBe(0);
  });
});

describe("missing material", () => {
  const need = (operationId: string, quantity: string) => ({
    operationId,
    itemId: "steel",
    stockKey: "steel@main",
    quantity,
  });
  it("gives stock and deliveries to the first that needs them, once", () => {
    const gaps = materialGaps({
      needs: [need("a", "6"), need("b", "6"), need("c", "6"), need("d", "1")],
      stock: new Map([["steel@main", "10"]]),
      arrivals: new Map([
        [
          "steel@main",
          [
            { day: "2026-03-02", quantity: "1" },
            { day: "2026-03-05", quantity: "4" },
          ],
        ],
      ]),
      ifOrderedNow: new Map([["steel@main", "2026-03-20"]]),
    });
    expect(gaps).toEqual([
      {
        operationId: "b",
        itemId: "steel",
        short: "2",
        expectedOn: "2026-03-05",
      },
      {
        operationId: "c",
        itemId: "steel",
        short: "6",
        expectedOn: "2026-03-20",
      },
      {
        operationId: "d",
        itemId: "steel",
        short: "1",
        expectedOn: "2026-03-20",
      },
    ]);
  });
  it("knows no day when nothing says one", () => {
    expect(
      materialGaps({
        needs: [need("a", "1")],
        stock: new Map([["steel@main", "-3"]]),
        arrivals: new Map(),
        ifOrderedNow: new Map(),
      }),
    ).toEqual([
      { operationId: "a", itemId: "steel", short: "1", expectedOn: null },
    ]);
  });
});

describe("what maintenance closes", () => {
  const now = 100 * HOUR;
  const horizon = 1000 * HOUR;
  const at = (hours: number) => new Date(hours * HOUR);
  const order = {
    impact: "none" as const,
    takesOffline: false,
    plannedStart: null,
    plannedEnd: null,
    actualStart: null,
    actualEnd: null,
    createdAt: at(90),
  };
  it("a fault closes until its planned end, or for as long as is known", () => {
    expect(closedBy({ ...order, impact: "down" }, now, horizon)).toEqual({
      start: 90 * HOUR,
      end: horizon,
      kind: "down",
      openEnded: true,
    });
    expect(
      closedBy(
        { ...order, impact: "down", actualStart: at(95), plannedEnd: at(120) },
        now,
        horizon,
      ),
    ).toMatchObject({ start: 95 * HOUR, end: 120 * HOUR, openEnded: false });
    // Its end went by, and it is still down.
    expect(
      closedBy({ ...order, impact: "down", plannedEnd: at(99) }, now, horizon),
    ).toMatchObject({ end: horizon, openEnded: true });
  });
  it("planned work closes its window only when it needs the machine", () => {
    const planned = { ...order, plannedStart: at(110), plannedEnd: at(115) };
    expect(closedBy(planned, now, horizon)).toBeNull();
    expect(
      closedBy({ ...planned, takesOffline: true }, now, horizon),
    ).toMatchObject({
      start: 110 * HOUR,
      end: 115 * HOUR,
      kind: "maintenance",
    });
    expect(closedBy({ ...order, takesOffline: true }, now, horizon)).toBeNull();
    expect(
      closedBy(
        { ...planned, impact: "planned", actualStart: at(98), actualEnd: null },
        now,
        horizon,
      ),
    ).toMatchObject({ start: 98 * HOUR, end: 115 * HOUR });
  });
  it("a machine that is down closes its work center until it is up, with no order", () => {
    expect(
      closedByMachine({ workCenterId: "saw", since: at(97) }, now, horizon),
    ).toEqual({
      workCenterId: "saw",
      start: 97 * HOUR,
      end: horizon,
      kind: "down",
      openEnded: true,
      orderId: "",
      number: "",
      projectId: "",
    });
    // A sender's clock ahead of ours: closed from now.
    expect(
      closedByMachine({ workCenterId: "saw", since: at(101) }, now, horizon),
    ).toMatchObject({ start: now });
    expect(
      closedByMachine({ workCenterId: "saw", since: null }, now, horizon),
    ).toMatchObject({ start: now });
  });
});

describe("hours of a person", () => {
  const span = (start: number, end: number) => ({
    start: new Date(start * HOUR),
    end: new Date(end * HOUR),
  });
  it("takes the first hours, across a break, and longer than the day", () => {
    const day = [span(8, 12), span(13, 17)];
    expect(firstHours(day, 5)).toEqual([span(8, 12), span(13, 14)]);
    expect(firstHours(day, 10)).toEqual([span(8, 12), span(13, 19)]);
    expect(withoutLast(day, 6)).toEqual([span(8, 10)]);
    expect(withoutLast(day, 20)).toEqual([]);
  });
  it("finds the Monday of a week", () => {
    expect(mondayOf("2026-03-01")).toBe("2026-02-23");
    expect(mondayOf("2026-03-02")).toBe("2026-03-02");
    expect(mondayOf("2026-03-08")).toBe("2026-03-02");
  });
});

describe("waiting before a plan", () => {
  it("waits for quiet, but not for ever", () => {
    expect(waitFor(1000, 1000)).toBe(QUIET_MS);
    expect(waitFor(LONGEST_WAIT_MS - 1000, 0)).toBe(1000);
    expect(waitFor(LONGEST_WAIT_MS * 2, 0)).toBe(0);
  });
});

describe("warnings about staffing", () => {
  const fine = {
    overtime: false,
    closed: false,
    away: false,
    unskilled: false,
    shiftId: "early",
    ownShiftId: "early",
    dayMinutes: 480,
    weekMinutes: 2400,
    usualDayMinutes: 480,
    usualWeekMinutes: 2400,
  };
  it("says what is odd, and nothing about a usual day", () => {
    expect(staffingWarnings(fine)).toEqual([]);
    expect(staffingWarnings({ ...fine, shiftId: null })).toEqual([]);
    expect(staffingWarnings({ ...fine, shiftId: "late" })).toEqual([
      "other_shift",
    ]);
    expect(staffingWarnings({ ...fine, dayMinutes: 481 })).toEqual([
      "too_many_hours",
    ]);
    expect(staffingWarnings({ ...fine, weekMinutes: 2401 })).toEqual([
      "too_many_hours",
    ]);
    expect(
      staffingWarnings({ ...fine, weekMinutes: 9999, usualWeekMinutes: null }),
    ).toEqual([]);
  });
  it("takes overtime for an answer, but not to being away or untrained", () => {
    const odd = {
      ...fine,
      closed: true,
      away: true,
      unskilled: true,
      shiftId: "late",
      dayMinutes: 900,
    };
    expect(staffingWarnings(odd)).toEqual([
      "away",
      "no_skill",
      "other_shift",
      "too_many_hours",
      "closed_day",
    ]);
    expect(staffingWarnings({ ...odd, overtime: true })).toEqual([
      "away",
      "no_skill",
    ]);
  });
});

describe("orders that make parts for others", () => {
  type Orders = Parameters<typeof linkParts>[0];
  type Operations = Parameters<typeof linkParts>[1];
  const order = (id: string, values = {}) =>
    ({ id, itemId: `item-${id}`, parentId: null, ...values }) as Orders[number];
  const operation = (id: string, orderId: string, dependsOn: string[] = []) =>
    ({
      id,
      orderId,
      dependsOn,
      startedAt: null,
    }) as unknown as Operations[number];
  const scene = () => ({
    orders: [order("parent"), order("child", { parentId: "parent" })],
    operations: [
      operation("p1", "parent"),
      operation("p2", "parent", ["p1"]),
      operation("c1", "child"),
      operation("c2", "child", ["c1"]),
    ],
  });
  it("come before the operation that takes the part", () => {
    const { orders, operations } = scene();
    linkParts(orders, operations, [
      { orderId: "parent", operationId: "p2", itemId: "item-child" },
    ]);
    expect(operations.map(({ dependsOn }) => dependsOn)).toEqual([
      [],
      ["p1", "c2"],
      [],
      ["c1"],
    ]);
  });
  it("come before the first ones when no line says which", () => {
    const { orders, operations } = scene();
    linkParts(orders, operations, []);
    expect(operations[0]?.dependsOn).toEqual(["c2"]);
    expect(operations[1]?.dependsOn).toEqual(["p1"]);
  });
  it("get material in the order the plan takes them", () => {
    const of = (id: string, values: object) =>
      order(id, {
        deadline: "soft",
        priority: "normal",
        dueDate: null,
        createdAt: new Date(0),
        ...values,
      });
    const sorted = [
      of("none", { deadline: "none", priority: "urgent" }),
      of("later", { dueDate: "2026-03-09" }),
      of("sooner", { dueDate: "2026-03-02" }),
      of("undated", {}),
      of("urgent", { priority: "urgent" }),
      of("hard", { deadline: "hard", priority: "low" }),
      of("asap", { deadline: "asap" }),
    ].sort(bySupply);
    expect(sorted.map(({ id }) => id)).toEqual([
      "asap",
      "hard",
      "urgent",
      "sooner",
      "later",
      "undated",
      "none",
    ]);
  });
});

import { describe, expect, it } from "vitest";
import type { SchedulePlan } from "@/fetchers/scheduling/schedule";
import { timelineScale } from "@/lib/schedule/timeline";
import { centerLanes, MIN_BAR, matches, orderLanes } from "./timeline-lanes";

const scale = timelineScale("2026-12-14", "week", "UTC", 1);
const operation = (
  id: string,
  orderId: string,
  start: string,
  end: string,
) => ({
  id,
  orderId,
  name: `Cut ${id}`,
  status: "ready",
  position: 0,
  workCenterId: "saw",
  assignee: null,
  start: `2026-12-${start}:00.000Z`,
  end: `2026-12-${end}:00.000Z`,
  bars: [],
});
const plan = {
  workCenters: [
    {
      id: "saw",
      name: "Saw",
      windows: [
        { start: "2026-12-15T07:00:00.000Z", end: "2026-12-15T15:00:00.000Z" },
      ],
      closures: [
        {
          start: "2026-12-16T00:00:00.000Z",
          end: "2026-12-17T00:00:00.000Z",
          kind: "down",
          order: null,
        },
      ],
      busy: [],
    },
    { id: "weld", name: "Weld", windows: [], closures: [], busy: [] },
  ],
  orders: ["1", "2"].map((id) => ({
    id,
    number: `WO-${id}`,
    item: { name: "Bracket", number: "P-1" },
    customerName: id === "2" ? "Alder Rail" : null,
    dueDate: "2026-12-16",
  })),
  operations: [
    operation("a", "1", "15T07:00", "15T07:05"),
    operation("b", "2", "15T07:02", "15T12:00"),
    operation("c", "2", "17T07:00", "17T12:00"),
  ],
} as unknown as SchedulePlan;

describe("the rows of the timeline", () => {
  it("has a row per work center and puts overlapping work under each other", () => {
    const [saw, weld] = centerLanes(plan, scale);
    expect(saw?.rows).toBe(2);
    expect(new Set(saw?.bars.slice(0, 2).map(({ row }) => row)).size).toBe(2);
    expect(saw?.closures).toHaveLength(1);
    expect(saw?.closed.length).toBeGreaterThan(0);
    expect(weld?.bars).toEqual([]);
  });

  it("draws closures at the same time as one stretch", () => {
    const closure = (
      start: string,
      end: string,
      kind: string,
      mo?: string,
    ) => ({
      start: `2026-12-${start}:00:00.000Z`,
      end: `2026-12-${end}:00:00.000Z`,
      kind,
      order: mo ? { id: mo, number: mo } : null,
    });
    const [saw] = plan.workCenters;
    const [lane] = centerLanes(
      {
        ...plan,
        workCenters: [
          {
            ...saw,
            closures: [
              closure("16T08", "17T00", "maintenance", "MO-1"),
              closure("16T06", "16T20", "down"),
              closure("17T06", "17T08", "maintenance", "MO-2"),
            ],
          },
        ],
      } as unknown as SchedulePlan,
      scale,
    );
    expect(lane?.closures.map(({ kind, orders }) => [kind, orders])).toEqual([
      ["down", ["MO-1"]],
      ["maintenance", ["MO-2"]],
    ]);
  });

  it("never draws a bar too small to press, and says what room is left", () => {
    const bars = centerLanes(plan, scale)[0]?.bars ?? [];
    const short = bars.find(({ id }) => id === "a");
    expect(short?.at.width).toBe(MIN_BAR);
    expect(short?.room).toBeGreaterThan(40);
    expect(bars.every(({ room }) => room >= 0)).toBe(true);
  });

  it("has a row per order, with the end of its due day", () => {
    const lanes = orderLanes(plan, scale);
    expect(lanes.map(({ order }) => order?.number)).toEqual(["WO-1", "WO-2"]);
    expect(lanes[1]?.bars.map(({ id }) => id)).toEqual(["b", "c"]);
    expect(lanes[0]?.due).toBeGreaterThan(0);
  });

  it("fades what a search is not after", () => {
    const bars = centerLanes(plan, scale, "alder")[0]?.bars ?? [];
    expect(bars.filter(({ faded }) => faded).map(({ id }) => id)).toEqual([
      "a",
    ]);
    const [first] = plan.operations;
    if (!first) throw new Error("operation");
    expect(matches("  ", first, undefined)).toBe(true);
    expect(matches("WO-1", first, plan.orders[0])).toBe(true);
    expect(matches("weld", first, plan.orders[0])).toBe(false);
  });
});

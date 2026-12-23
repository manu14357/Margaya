import { describe, expect, it } from "vitest";
import { genealogyNodes } from "@/components/lots/genealogy-graph";
import type { LotTrace } from "@/fetchers/lots/recalls";
import type {
  OperationBatch,
  TimeAnalysisOperation,
} from "@/fetchers/production/extras";
import { HttpError } from "@/lib/http-error";
import { scaleEnd } from "./analysis-tab";
import { aboutMember, warningCodes } from "./batches-tab";
import { layoutFlow } from "./order-flow";
import { pickOperations } from "./order-materials-section";

describe("order flow layout", () => {
  it("chains by position when there are no links", () => {
    const layout = layoutFlow([
      { id: "a", dependsOn: [] },
      { id: "b", dependsOn: [] },
      { id: "c", dependsOn: [] },
    ]);
    expect(layout.columns).toBe(3);
    expect(layout.place.get("c")).toEqual({ column: 2, row: 0 });
    expect(layout.edges).toEqual([
      { from: "a", to: "b" },
      { from: "b", to: "c" },
    ]);
  });

  it("puts parallel work in one column, by the longest path", () => {
    const layout = layoutFlow([
      { id: "a", dependsOn: [] },
      { id: "b", dependsOn: ["a"] },
      { id: "c", dependsOn: ["a"] },
      { id: "d", dependsOn: ["b", "c"] },
    ]);
    expect(layout.columns).toBe(3);
    expect(layout.rows).toBe(2);
    expect(layout.place.get("c")).toEqual({ column: 1, row: 1 });
    expect(layout.place.get("d")).toEqual({ column: 2, row: 0 });
  });

  it("survives a loop and links to unknown operations", () => {
    const layout = layoutFlow([
      { id: "a", dependsOn: ["b", "gone"] },
      { id: "b", dependsOn: ["a"] },
    ]);
    expect(layout.place.size).toBe(2);
    // No empty column in front of the loop.
    expect(layout.columns).toBe(2);
    expect(
      [...layout.place.values()].map((spot) => spot.column).sort(),
    ).toEqual([0, 1]);
    expect(layout.edges.some((edge) => edge.from === "gone")).toBe(false);
  });

  it("is empty for no operations", () => {
    const layout = layoutFlow([]);
    expect(layout.columns).toBe(0);
    expect(layout.rows).toBe(0);
  });
});

const lot = (id: string, number: string) => ({
  id,
  number,
  item: { number: "I-1", name: "Part" },
});

describe("genealogy nodes", () => {
  it("links issued lots into orders and orders into made lots", () => {
    const trace = {
      up: {
        lots: [lot("raw", "L-RAW")],
        orders: [
          { id: "wo", number: "WO-1", item: { number: "I-2", name: "Shaft" } },
        ],
        links: [{ kind: "issued", lotId: "raw", orderId: "wo" }],
      },
      down: {
        lots: [lot("made", "L-MADE"), lot("raw", "L-RAW")],
        orders: [{ id: "wo", number: "WO-1", item: null }],
        links: [
          { kind: "made", lotId: "made", orderId: "wo" },
          { fromLotId: "made", toLotId: "split" },
        ],
      },
    } as unknown as LotTrace;
    const nodes = genealogyNodes(trace, "made");
    const byId = new Map(nodes.map((node) => [node.id, node]));
    expect(nodes).toHaveLength(3);
    expect(byId.get("order:wo")?.dependsOn).toEqual(["lot:raw"]);
    expect(byId.get("lot:made")?.dependsOn).toEqual(["order:wo"]);
    expect(byId.get("lot:made")?.center).toBe(true);
    expect(byId.get("order:wo")?.subtitle).toBe("I-2 · Shaft");
  });
});

describe("time analysis scale", () => {
  const op = (max: number | null, plannedTotal: number, count: number) =>
    ({
      box: max === null ? null : { min: 0, q1: 0, median: 0, q3: 0, max },
      plannedTotal,
      count,
    }) as unknown as TimeAnalysisOperation;

  it("rounds the largest value up", () => {
    expect(scaleEnd([op(37, 0, 1)])).toBe(40);
    expect(scaleEnd([op(12, 300, 2)])).toBe(200);
  });

  it("has a scale without data", () => {
    expect(scaleEnd([])).toBe(1);
    expect(scaleEnd([op(null, 0, 0)])).toBe(1);
  });
});

describe("batch warning codes", () => {
  it("names the order a problem is about", () => {
    const about = aboutMember({
      members: [{ operationId: "op-2", workOrderNumber: "WO-2" }],
    } as unknown as OperationBatch);
    const problem = { code: "finish_short", severity: "block", message: "" };
    expect(
      about({
        ...problem,
        severity: "block",
        target: { type: "x", id: "op-2" },
      }),
    ).toBe("WO-2");
    expect(about({ ...problem, severity: "block" })).toBeUndefined();
  });

  it("reads warning-only 409s", () => {
    const body = JSON.stringify({
      problems: [
        { code: "short", severity: "warn" },
        { code: "late", severity: "warn" },
      ],
    });
    expect(warningCodes(new HttpError(409, body))).toEqual(["short", "late"]);
  });

  it("ignores blocks, other statuses and text bodies", () => {
    const blocked = JSON.stringify({
      problems: [{ code: "x", severity: "block" }],
    });
    expect(warningCodes(new HttpError(409, blocked))).toEqual([]);
    expect(warningCodes(new HttpError(422, "{}"))).toEqual([]);
    expect(warningCodes(new HttpError(409, "plain text"))).toEqual([]);
    expect(warningCodes(new Error("x"))).toEqual([]);
  });
});

describe("pick list operations", () => {
  it("lists each operation once and skips unplanned material", () => {
    const cut = { id: "cut", name: "Cut" };
    expect(
      pickOperations([
        { operation: cut },
        { operation: null },
        { operation: { ...cut } },
      ]),
    ).toEqual([cut]);
    expect(pickOperations([])).toEqual([]);
  });
});

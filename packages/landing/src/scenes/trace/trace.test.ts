import { describe, expect, it } from "vitest";
import { finalStateOf } from "../../demo";
import { TALL_GRAPH, TRACE_EDGES, WIDE_GRAPH } from "./state";
import { createTraceScene } from "./trace-scene";

describe("trace scene", () => {
  it("ends on the trace", () => {
    expect(finalStateOf(createTraceScene()).tab).toBe("trace");
  });

  for (const [name, graph] of [
    ["wide", WIDE_GRAPH],
    ["tall", TALL_GRAPH],
  ] as const) {
    it(`keeps every box of the ${name} graph inside it and apart`, () => {
      const { box, nodes, width, height } = graph;
      for (const node of nodes) {
        expect(node.x - box.width / 2).toBeGreaterThanOrEqual(0);
        expect(node.x + box.width / 2).toBeLessThanOrEqual(width);
        expect(node.y - box.height / 2).toBeGreaterThanOrEqual(0);
        expect(node.y + box.height / 2).toBeLessThanOrEqual(height);
        for (const other of nodes) {
          if (other === node) continue;
          const apart =
            Math.abs(other.x - node.x) >= box.width ||
            Math.abs(other.y - node.y) >= box.height;
          expect(apart, `${node.id} and ${other.id}`).toBe(true);
        }
      }
    });

    it(`draws the ${name} graph from the delivery to the customers`, () => {
      const order = new Map(graph.nodes.map((node) => [node.id, node.order]));
      for (const [from, to] of TRACE_EDGES) {
        expect(order.get(from)).toBeLessThan(order.get(to) ?? 0);
      }
    });
  }
});

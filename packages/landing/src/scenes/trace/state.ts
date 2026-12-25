export type TraceState = { tab: "lot" | "trace" };
export type TraceAction = { type: "open"; tab: TraceState["tab"] };

export const initialTraceState: TraceState = { tab: "lot" };

export function traceReducer(
  state: TraceState,
  action: TraceAction,
): TraceState {
  return state.tab === action.tab ? state : { tab: action.tab };
}

export type TraceNodeId =
  | "receiptA"
  | "receiptB"
  | "materialA"
  | "materialB"
  | "job"
  | "lot"
  | "shipmentA"
  | "shipmentB";

export type TraceNode = {
  id: TraceNodeId;
  /** Centre of the box, in the graph's own units. */
  x: number;
  y: number;
  /** The step it appears at, from the delivery to the customers. */
  order: number;
};

export type TraceGraph = {
  width: number;
  height: number;
  box: { width: number; height: number };
  nodes: readonly TraceNode[];
};

export const TRACE_EDGES: readonly (readonly [TraceNodeId, TraceNodeId])[] = [
  ["receiptA", "materialA"],
  ["receiptB", "materialB"],
  ["materialA", "job"],
  ["materialB", "job"],
  ["job", "lot"],
  ["lot", "shipmentA"],
  ["lot", "shipmentB"],
];

/** Material flows left to right. */
export const WIDE_GRAPH: TraceGraph = {
  width: 712,
  height: 268,
  box: { width: 118, height: 62 },
  nodes: [
    { id: "receiptA", x: 59, y: 78, order: 0 },
    { id: "receiptB", x: 59, y: 190, order: 0 },
    { id: "materialA", x: 207, y: 78, order: 1 },
    { id: "materialB", x: 207, y: 190, order: 1 },
    { id: "job", x: 356, y: 134, order: 2 },
    { id: "lot", x: 505, y: 134, order: 3 },
    { id: "shipmentA", x: 653, y: 78, order: 4 },
    { id: "shipmentB", x: 653, y: 190, order: 4 },
  ],
};

/** On a phone it flows from top to bottom. */
export const TALL_GRAPH: TraceGraph = {
  width: 440,
  height: 420,
  box: { width: 196, height: 58 },
  nodes: [
    { id: "receiptA", x: 104, y: 29, order: 0 },
    { id: "receiptB", x: 336, y: 29, order: 0 },
    { id: "materialA", x: 104, y: 119, order: 1 },
    { id: "materialB", x: 336, y: 119, order: 1 },
    { id: "job", x: 220, y: 209, order: 2 },
    { id: "lot", x: 220, y: 299, order: 3 },
    { id: "shipmentA", x: 104, y: 391, order: 4 },
    { id: "shipmentB", x: 336, y: 391, order: 4 },
  ],
};

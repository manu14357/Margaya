"use client";

import {
  ArrowLeftRight,
  Barcode,
  Factory,
  GitFork,
  History,
  LayoutList,
  type LucideIcon,
  Package,
  PackageCheck,
  Truck,
} from "lucide-react";
import { useMemo } from "react";
import { useLandingCopy } from "../../copy";
import {
  type DemoScene,
  DemoStage,
  type SceneRenderProps,
  step,
} from "../../demo";
import { cn } from "../../lib/cn";
import { ReplicaShell, ToneBadge, TopBar } from "../../replica";
import {
  initialTraceState,
  TALL_GRAPH,
  TRACE_EDGES,
  type TraceAction,
  type TraceGraph,
  type TraceNode,
  type TraceNodeId,
  type TraceState,
  traceReducer,
  WIDE_GRAPH,
} from "./state";

const ICONS: Record<TraceNodeId, LucideIcon> = {
  receiptA: PackageCheck,
  receiptB: PackageCheck,
  materialA: Package,
  materialB: Package,
  job: Factory,
  lot: Barcode,
  shipmentA: Truck,
  shipmentB: Truck,
};

/** How long each step of the graph waits for the one before it, in ms. */
const STEP_DELAY = 380;

/**
 * A batch's page: opening Trace draws where its material came from, the work
 * order that made it, and the customers who received it.
 */
export function createTraceScene(): DemoScene<TraceState, TraceAction> {
  return {
    id: "trace",
    initialState: initialTraceState,
    reducer: traceReducer,
    script: [
      step.wait(1200),
      step.click("trace-tab-trace", { type: "open", tab: "trace" }),
      step.wait(6200),
    ],
    render: (props) => <TraceView {...props} />,
  };
}

function TraceView({
  state,
  dispatch,
  compact,
}: SceneRenderProps<TraceState, TraceAction>) {
  const copy = useLandingCopy().demo.trace;
  const tabs = [
    { id: "lot", icon: LayoutList },
    { id: "trace", icon: GitFork },
    { id: "movements", icon: ArrowLeftRight },
    { id: "history", icon: History },
  ] as const;
  const facts = [
    { label: copy.where, value: copy.rack },
    { label: copy.made, value: copy.order },
    { label: copy.good, value: copy.noExpiry },
  ];

  return (
    <ReplicaShell>
      <TopBar
        compact
        place={
          <>
            <Barcode
              aria-hidden
              className="size-4 shrink-0 text-(--area-lots)"
            />
            <span className="truncate">{copy.place}</span>
          </>
        }
      />
      <div className="shrink-0 px-6 pt-5">
        <p className="flex items-center gap-2 text-xs">
          <span className="font-mono text-muted-foreground">{copy.lot}</span>
          <ToneBadge tone="success">{copy.status}</ToneBadge>
        </p>
        <h3 className="mt-1.5 font-semibold text-foreground text-xl tracking-tight">
          {copy.item}
        </h3>
      </div>
      <div className="mt-3 flex h-10 shrink-0 items-center gap-1 border-border/80 border-b px-5">
        {tabs.map(({ id, icon: Icon }) => {
          const active = id === state.tab;
          const className = cn(
            "relative inline-flex h-10 items-center gap-1.5 px-2 font-medium text-[13px]",
            active ? "text-foreground" : "text-muted-foreground",
          );
          const body = (
            <>
              <Icon aria-hidden className="size-3.5" />
              {copy.tabs[id]}
              {active && (
                <span
                  aria-hidden
                  className="absolute inset-x-1 -bottom-px h-0.5 rounded-full bg-primary"
                />
              )}
            </>
          );
          return id === "lot" || id === "trace" ? (
            <button
              key={id}
              type="button"
              data-demo={`trace-tab-${id}`}
              aria-pressed={active}
              onClick={() => dispatch({ type: "open", tab: id })}
              className={cn(
                className,
                "cursor-pointer rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring",
              )}
            >
              {body}
            </button>
          ) : (
            <span key={id} className={className}>
              {body}
            </span>
          );
        })}
      </div>
      <div className="relative min-h-0 flex-1 overflow-hidden px-6 py-5">
        {state.tab === "lot" ? (
          <dl className="divide-y divide-border rounded-xl border border-border bg-card px-4">
            {facts.map((fact) => (
              <div key={fact.label} className="flex items-center gap-4 py-3">
                <dt className="w-28 shrink-0 text-muted-foreground text-sm">
                  {fact.label}
                </dt>
                <dd className="min-w-0 truncate text-foreground text-sm">
                  {fact.value}
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <Graph graph={compact ? TALL_GRAPH : WIDE_GRAPH} tall={compact} />
        )}
      </div>
    </ReplicaShell>
  );
}

function edgePath(
  from: TraceNode,
  to: TraceNode,
  { box }: TraceGraph,
  tall: boolean,
): string {
  if (tall) {
    const y1 = from.y + box.height / 2;
    const y2 = to.y - box.height / 2;
    const mid = (y1 + y2) / 2;
    return `M${from.x},${y1} C${from.x},${mid} ${to.x},${mid} ${to.x},${y2}`;
  }
  const x1 = from.x + box.width / 2;
  const x2 = to.x - box.width / 2;
  const mid = (x1 + x2) / 2;
  return `M${x1},${from.y} C${mid},${from.y} ${mid},${to.y} ${x2},${to.y}`;
}

/**
 * The genealogy graph. Boxes and lines appear step by step with entry
 * transitions, which cost no script and are off with reduced motion.
 */
function Graph({ graph, tall }: { graph: TraceGraph; tall: boolean }) {
  const copy = useLandingCopy().demo.trace;
  const { width, height, box, nodes } = graph;
  const node = (id: TraceNodeId) =>
    nodes.find((candidate) => candidate.id === id);
  const words: Record<TraceNodeId, { title: string; detail: string }> = {
    receiptA: copy.receiptA,
    receiptB: copy.receiptB,
    materialA: copy.materialA,
    materialB: copy.materialB,
    job: copy.job,
    lot: { title: copy.lot, detail: copy.item },
    shipmentA: copy.shipmentA,
    shipmentB: copy.shipmentB,
  };
  return (
    // Material flows left to right in every language, as in the app.
    <div dir="ltr">
      {!tall && (
        <div className="flex justify-between font-medium text-muted-foreground text-xs">
          <span>{copy.madeFrom}</span>
          <span>{copy.sentOut}</span>
        </div>
      )}
      <div className="relative mx-auto" style={{ width, height }}>
        <svg
          aria-hidden="true"
          width={width}
          height={height}
          className="absolute inset-0 text-muted-foreground/60"
        >
          {TRACE_EDGES.map(([from, to]) => {
            const a = node(from);
            const b = node(to);
            if (!a || !b) return null;
            return (
              <path
                key={`${from}-${to}`}
                d={edgePath(a, b, graph, tall)}
                fill="none"
                stroke="currentColor"
                strokeWidth={1.5}
                pathLength={1}
                strokeDasharray="1"
                className="transition-[stroke-dashoffset] duration-500 ease-out [stroke-dashoffset:0] motion-reduce:transition-none starting:[stroke-dashoffset:1]"
                style={{ transitionDelay: `${b.order * STEP_DELAY - 200}ms` }}
              />
            );
          })}
        </svg>
        {nodes.map(({ id, x, y, order }) => {
          const Icon = ICONS[id];
          const center = id === "lot";
          return (
            <div
              key={id}
              className={cn(
                "absolute flex flex-col justify-center gap-0.5 rounded-lg border bg-card px-2.5 shadow-xs transition-[opacity,translate] duration-500 ease-out motion-reduce:transition-none starting:translate-y-1.5 starting:opacity-0",
                id === "job" && "border-dashed",
                center && "border-primary ring-1 ring-primary",
              )}
              style={{
                left: x - box.width / 2,
                top: y - box.height / 2,
                width: box.width,
                height: box.height,
                transitionDelay: `${order * STEP_DELAY}ms`,
              }}
            >
              <span className="flex min-w-0 items-center gap-1.5 font-medium text-[13px] text-foreground">
                <Icon
                  aria-hidden
                  className={cn(
                    "size-3.5 shrink-0",
                    center ? "text-primary" : "text-muted-foreground",
                  )}
                />
                <span className="truncate">{words[id].title}</span>
              </span>
              <span className="truncate text-muted-foreground text-xs">
                {words[id].detail}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** The batch trace demo, ready to drop into a section. */
export function TraceDemo({ className }: { className?: string }) {
  const copy = useLandingCopy().scenes.trace;
  const scene = useMemo(() => createTraceScene(), []);
  return (
    <DemoStage
      scene={scene}
      caption={copy.caption}
      description={copy.description}
      size={{ width: 760, height: 560 }}
      compactSize={{ width: 480, height: 640 }}
      compactBelow={420}
      className={className}
    />
  );
}

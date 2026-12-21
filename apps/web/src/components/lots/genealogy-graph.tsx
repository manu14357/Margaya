import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { SectionEmpty } from "@/components/maintenance/maintenance-common";
import { layoutFlow } from "@/components/production/order-flow";
import type { LotTrace } from "@/fetchers/lots/recalls";
import { cn } from "@/lib/cn";

// A lot's whole genealogy as one graph: what it was made from on the
// left, what it went into on the right, through work orders. Material flows
// left to right; each box opens its lot or order.

const W = 176;
const H = 56;
const GAP_X = 48;
const GAP_Y = 14;

type GraphNode = {
  id: string;
  kind: "lot" | "order";
  recordId: string;
  title: string;
  subtitle: string;
  center: boolean;
  dependsOn: string[];
};

/** Lots and orders of both directions, with what flows into each. */
export function genealogyNodes(
  trace: LotTrace,
  centerLotId: string,
): GraphNode[] {
  const nodes = new Map<string, GraphNode>();
  const into = (id: string, from: string) => {
    const node = nodes.get(id);
    if (node && !node.dependsOn.includes(from) && id !== from)
      node.dependsOn.push(from);
  };
  for (const traced of [trace.up, trace.down]) {
    if (!traced) continue;
    for (const lot of traced.lots) {
      if (nodes.has(`lot:${lot.id}`)) continue;
      nodes.set(`lot:${lot.id}`, {
        id: `lot:${lot.id}`,
        kind: "lot",
        recordId: lot.id,
        title: lot.number,
        subtitle: `${lot.item.number} · ${lot.item.name}`,
        center: lot.id === centerLotId,
        dependsOn: [],
      });
    }
    for (const order of traced.orders) {
      if (nodes.has(`order:${order.id}`) || !order.number) continue;
      nodes.set(`order:${order.id}`, {
        id: `order:${order.id}`,
        kind: "order",
        recordId: order.id,
        title: order.number,
        subtitle: order.item ? `${order.item.number} · ${order.item.name}` : "",
        center: false,
        dependsOn: [],
      });
    }
  }
  for (const traced of [trace.up, trace.down]) {
    for (const link of traced?.links ?? []) {
      if ("orderId" in link) {
        if (link.kind === "issued")
          into(`order:${link.orderId}`, `lot:${link.lotId}`);
        else into(`lot:${link.lotId}`, `order:${link.orderId}`);
      } else {
        into(`lot:${link.toLotId}`, `lot:${link.fromLotId}`);
      }
    }
  }
  return [...nodes.values()];
}

export function GenealogyGraph({
  workspaceId,
  trace,
  lotId,
}: {
  workspaceId: string;
  trace: LotTrace;
  lotId: string;
}) {
  const { t } = useTranslation();
  const nodes = genealogyNodes(trace, lotId);
  if (nodes.length <= 1) {
    return <SectionEmpty>{t("lots:graph.empty")}</SectionEmpty>;
  }
  const layout = layoutFlow(nodes);
  const width = layout.columns * (W + GAP_X) - GAP_X;
  const height = layout.rows * (H + GAP_Y) - GAP_Y;
  const at = (id: string) => {
    const spot = layout.place.get(id) ?? { column: 0, row: 0 };
    return { x: spot.column * (W + GAP_X), y: spot.row * (H + GAP_Y) };
  };
  return (
    <section
      aria-label={t("lots:graph.title")}
      className="flex min-w-0 flex-col gap-2"
    >
      <p className="text-muted-foreground text-sm">
        {t("lots:graph.description")}
      </p>
      <div className="min-w-0 overflow-x-auto pb-2">
        <div className="relative" style={{ width, height }}>
          <svg
            aria-hidden="true"
            width={width}
            height={height}
            className="absolute inset-0 text-border"
          >
            <defs>
              <marker
                id="genealogy-arrow"
                viewBox="0 0 8 8"
                refX="7"
                refY="4"
                markerWidth="8"
                markerHeight="8"
                orient="auto"
              >
                <path d="M0,0 L8,4 L0,8 z" fill="currentColor" />
              </marker>
            </defs>
            {layout.edges.map(({ from, to }) => {
              const a = at(from);
              const b = at(to);
              // Merged back into a lot it came from: the arrow returns.
              const back = b.x <= a.x;
              const x1 = back ? a.x : a.x + W;
              const y1 = a.y + H / 2;
              const x2 = back ? b.x + W + 2 : b.x - 2;
              const y2 = b.y + H / 2;
              const mid = (x1 + x2) / 2;
              return (
                <path
                  key={`${from}-${to}`}
                  d={`M${x1},${y1} C${mid},${y1} ${mid},${y2} ${x2},${y2}`}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={1.5}
                  markerEnd="url(#genealogy-arrow)"
                />
              );
            })}
          </svg>
          {nodes.map((node) => {
            const { x, y } = at(node.id);
            const className = cn(
              "absolute flex flex-col justify-center gap-0.5 rounded-lg border bg-card px-2.5 text-sm shadow-xs outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring",
              node.kind === "order" && "border-dashed",
              node.center && "border-primary ring-1 ring-primary",
            );
            const style = { left: x, top: y, width: W, height: H };
            const body = (
              <>
                <span className="truncate font-medium">
                  {node.kind === "order"
                    ? t("lots:graph.order", { number: node.title })
                    : node.title}
                </span>
                <span className="truncate text-muted-foreground text-xs">
                  {node.subtitle}
                </span>
              </>
            );
            return node.kind === "lot" ? (
              <Link
                key={node.id}
                to="/dashboard/workspace/$workspaceId/lots/lot/$lotId"
                params={{ workspaceId, lotId: node.recordId }}
                className={className}
                style={style}
                aria-current={node.center ? "true" : undefined}
              >
                {body}
              </Link>
            ) : (
              <Link
                key={node.id}
                to="/dashboard/workspace/$workspaceId/production/orders/$orderId"
                params={{ workspaceId, orderId: node.recordId }}
                className={className}
                style={style}
              >
                {body}
              </Link>
            );
          })}
        </div>
      </div>
    </section>
  );
}

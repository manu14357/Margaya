import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useFormatQuantity } from "@/components/inventory/quantity";
import { EmptyState } from "@/components/maintenance/maintenance-common";
import { Badge } from "@/components/ui/badge";
import type { WorkOrder } from "@/fetchers/production/work-orders";
import { useOrderExtras } from "@/hooks/queries/production/use-extras";
import { cn } from "@/lib/cn";
import { OperationStatusBadge } from "./status";

// The order's operations as a flow chart: each column is a step that
// waits for the ones before it. Without dependency links the operations run
// in their order. A page tab of the order, not a side panel.

export const CARD_WIDTH = 208;
const CARD_HEIGHT = 84;
/** With a line for the supplier that has the work. */
const TALL_CARD_HEIGHT = 112;
const GAP_X = 56;
const GAP_Y = 20;

type Node = { id: string; dependsOn: readonly string[] };
export type FlowLayout = {
  columns: number;
  rows: number;
  place: Map<string, { column: number; row: number }>;
  edges: { from: string; to: string }[];
};

/** Columns by longest path from a start; a loop is cut where it closes. */
export function layoutFlow(operations: readonly Node[]): FlowLayout {
  const linked = operations.some((one) => one.dependsOn.length > 0);
  const ids = new Set(operations.map((one) => one.id));
  const before = new Map<string, string[]>(
    operations.map((one, index) => [
      one.id,
      linked
        ? one.dependsOn.filter((id) => ids.has(id))
        : index > 0
          ? [operations[index - 1]?.id ?? ""]
          : [],
    ]),
  );
  const column = new Map<string, number>();
  const visiting = new Set<string>();
  const depth = (id: string): number => {
    const known = column.get(id);
    if (known !== undefined) return known;
    // A link back (a lot split and merged again) moves nothing.
    if (visiting.has(id)) return -1;
    visiting.add(id);
    const deps = before.get(id) ?? [];
    const value = deps.length === 0 ? 0 : Math.max(...deps.map(depth)) + 1;
    visiting.delete(id);
    column.set(id, value);
    return value;
  };
  for (const one of operations) depth(one.id);
  const rowsUsed = new Map<number, number>();
  const place = new Map<string, { column: number; row: number }>();
  for (const one of operations) {
    const col = column.get(one.id) ?? 0;
    const row = rowsUsed.get(col) ?? 0;
    rowsUsed.set(col, row + 1);
    place.set(one.id, { column: col, row });
  }
  const edges = operations.flatMap((one) =>
    (before.get(one.id) ?? []).map((from) => ({ from, to: one.id })),
  );
  return {
    columns: Math.max(0, ...[...column.values()].map((c) => c + 1)),
    rows: Math.max(0, ...rowsUsed.values()),
    place,
    edges,
  };
}

export function OrderFlow({
  workspaceId,
  order,
}: {
  workspaceId: string;
  order: WorkOrder;
}) {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  const extras = useOrderExtras(workspaceId, order.id);
  const operations = order.operations.filter(
    (one) => one.status !== "cancelled",
  );
  if (operations.length === 0) {
    return (
      <EmptyState
        title={t("production:flow.empty.title")}
        description={t("production:flow.empty.description")}
      />
    );
  }
  const outside = new Map(
    (extras.data?.outside ?? [])
      .filter((one) => one.status !== "cancelled")
      .map((one) => [one.operationId, one]),
  );
  const cardHeight = operations.some((one) => outside.has(one.id))
    ? TALL_CARD_HEIGHT
    : CARD_HEIGHT;
  const layout = layoutFlow(operations);
  const width = layout.columns * (CARD_WIDTH + GAP_X) - GAP_X;
  const height = layout.rows * (cardHeight + GAP_Y) - GAP_Y;
  const at = (id: string) => {
    const spot = layout.place.get(id) ?? { column: 0, row: 0 };
    return {
      x: spot.column * (CARD_WIDTH + GAP_X),
      y: spot.row * (cardHeight + GAP_Y),
    };
  };
  return (
    <section
      aria-label={t("production:flow.title")}
      className="flex min-w-0 flex-col gap-3"
    >
      <p className="text-muted-foreground text-sm">
        {t("production:flow.description")}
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
                id="flow-arrow"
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
              const x1 = a.x + CARD_WIDTH;
              const y1 = a.y + cardHeight / 2;
              const x2 = b.x - 2;
              const y2 = b.y + cardHeight / 2;
              const mid = (x1 + x2) / 2;
              return (
                <path
                  key={`${from}-${to}`}
                  d={`M${x1},${y1} C${mid},${y1} ${mid},${y2} ${x2},${y2}`}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={1.5}
                  markerEnd="url(#flow-arrow)"
                />
              );
            })}
          </svg>
          {operations.map((operation) => {
            const { x, y } = at(operation.id);
            const away = outside.get(operation.id);
            return (
              <Link
                key={operation.id}
                to="/dashboard/workspace/$workspaceId/production/floor/operations/$operationId"
                params={{ workspaceId, operationId: operation.id }}
                className={cn(
                  "absolute flex flex-col justify-between gap-1 rounded-lg border bg-card p-2.5 text-sm shadow-xs outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring",
                  operation.reworkOfId && "border-dashed",
                )}
                style={{
                  left: x,
                  top: y,
                  width: CARD_WIDTH,
                  height: cardHeight,
                }}
              >
                <span className="truncate font-medium">{operation.name}</span>
                <span className="flex items-center justify-between gap-2">
                  <OperationStatusBadge status={operation.status} />
                  <span className="text-muted-foreground tabular-nums">
                    {format(operation.goodQuantity)} /{" "}
                    {format(operation.targetQuantity)}
                  </span>
                </span>
                {away && (
                  <span className="flex min-w-0 items-center gap-2 text-xs">
                    <Badge
                      variant={away.status === "received" ? "success" : "info"}
                      size="sm"
                    >
                      {t(`production:extras.outside.status.${away.status}`)}
                    </Badge>
                    <span className="truncate text-muted-foreground">
                      {away.supplierName}
                    </span>
                  </span>
                )}
              </Link>
            );
          })}
        </div>
      </div>
    </section>
  );
}

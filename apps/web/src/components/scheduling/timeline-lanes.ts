import type {
  PlanOperation,
  PlanOrder,
  PlanWorkCenter,
  SchedulePlan,
} from "@/fetchers/scheduling/schedule";
import {
  closedSpans,
  type Placed,
  place,
  type Span,
  stack,
  type TimelineScale,
  timeOf,
} from "@/lib/schedule/timeline";
import { addDays, startOfDay } from "@/lib/schedule/zoned";

// The plan as rows of bars: one row for each work center, or for each order.

export type LaneBar = Span & {
  id: string;
  operation: PlanOperation;
  order: PlanOrder | undefined;
  at: Placed;
  /** The stretches somebody works on it, inside the bar. */
  work: Placed[];
  row: number;
  /** Free pixels after it in its row: where a short bar's name goes. */
  room: number;
  startsBefore: boolean;
  endsAfter: boolean;
  /** Not what the search looks for. */
  faded: boolean;
};

type Shade = Placed & { key: string };
export type Closure = Shade & {
  kind: PlanWorkCenter["closures"][number]["kind"];
  /** The numbers of the maintenance orders behind it. */
  orders: string[];
};

export type Lane = {
  id: string;
  rows: number;
  bars: LaneBar[];
  closed: Shade[];
  closures: Closure[];
  /** Work in projects the reader can't see. */
  busy: Shade[];
  workCenter?: PlanWorkCenter;
  order?: PlanOrder;
  /** Where the order's due day ends, when that is in the window. */
  due?: number;
};

/** The least a bar takes, so that it can be seen and pressed. */
export const MIN_BAR = 10;

const ms = (iso: string) => Date.parse(iso);
const spanOf = (one: { start: string; end: string }): Span => ({
  start: ms(one.start),
  end: ms(one.end),
});

const shades = (spans: readonly Span[], scale: TimelineScale): Shade[] =>
  spans.flatMap((span) => {
    const at = place(span, scale);
    return at ? [{ ...at, key: String(span.start) }] : [];
  });

export function matches(
  text: string,
  operation: PlanOperation,
  order: PlanOrder | undefined,
) {
  const wanted = text.trim().toLowerCase();
  if (!wanted) return true;
  return [
    operation.name,
    operation.assignee?.name,
    order?.number,
    order?.item.name,
    order?.item.number,
    order?.customerName,
  ].some((value) => value?.toLowerCase().includes(wanted));
}

function barsOf(
  operations: readonly PlanOperation[],
  orders: ReadonlyMap<string, PlanOrder>,
  scale: TimelineScale,
  search: string,
): { rows: number; bars: LaneBar[] } {
  const shown = operations.flatMap((operation) => {
    if (!operation.start || !operation.end) return [];
    const span = { start: ms(operation.start), end: ms(operation.end) };
    const at = place(span, scale);
    return at ? [{ operation, span, at }] : [];
  });
  const { rows, row } = stack(
    shown.map(({ span }) => span),
    timeOf(MIN_BAR, scale),
  );
  const bars: LaneBar[] = shown
    .map(({ operation, span, at }, index) => {
      const order = orders.get(operation.orderId);
      return {
        ...span,
        id: operation.id,
        operation,
        order,
        at: { left: at.left, width: Math.max(MIN_BAR, at.width) },
        work: operation.bars.flatMap((bar) => {
          const part = place(spanOf(bar), scale);
          return part ? [{ ...part, left: part.left - at.left }] : [];
        }),
        row: row[index] ?? 0,
        room: 0,
        startsBefore: span.start < scale.from,
        endsAfter: span.end > scale.to,
        faded: !matches(search, operation, order),
      };
    })
    .sort((a, b) => a.start - b.start);
  for (const line of groupBy(bars, (bar) => String(bar.row)).values()) {
    line.forEach(({ at }, index) => {
      const bar = line[index] as LaneBar;
      const until = line[index + 1]?.at.left ?? scale.width;
      bar.room = Math.max(0, until - at.left - at.width);
    });
  }
  return { rows, bars };
}

function groupBy<T>(list: readonly T[], key: (one: T) => string) {
  const groups = new Map<string, T[]>();
  for (const one of list) {
    const group = groups.get(key(one));
    if (group) group.push(one);
    else groups.set(key(one), [one]);
  }
  return groups;
}

const orderMap = (plan: SchedulePlan) =>
  new Map(plan.orders.map((order) => [order.id, order]));

/**
 * Closures at the same time are one stretch: a machine that is down with its
 * repair order open would otherwise show two names on top of each other.
 */
function joinedClosures(closures: PlanWorkCenter["closures"]) {
  const joined: (Span & Pick<Closure, "kind" | "orders">)[] = [];
  const sorted = closures
    .map((one) => ({ ...spanOf(one), kind: one.kind, order: one.order }))
    .sort((a, b) => a.start - b.start);
  for (const { start, end, kind, order } of sorted) {
    const last = joined.at(-1);
    if (!last || start >= last.end) {
      joined.push({ start, end, kind, orders: order ? [order.number] : [] });
      continue;
    }
    last.end = Math.max(last.end, end);
    if (kind === "down") last.kind = kind;
    if (order && !last.orders.includes(order.number))
      last.orders.push(order.number);
  }
  return joined;
}

/** A row for every work center, idle ones too: an empty row is free time. */
export function centerLanes(
  plan: SchedulePlan,
  scale: TimelineScale,
  search = "",
): Lane[] {
  const orders = orderMap(plan);
  const at = groupBy(plan.operations, (one) => one.workCenterId ?? "");
  return plan.workCenters.map((workCenter) => ({
    id: workCenter.id,
    workCenter,
    ...barsOf(at.get(workCenter.id) ?? [], orders, scale, search),
    closed: shades(closedSpans(workCenter.windows.map(spanOf), scale), scale),
    closures: joinedClosures(workCenter.closures).flatMap(
      ({ kind, orders: numbers, ...span }, index) => {
        const placed = place(span, scale);
        return placed
          ? [{ ...placed, key: `${index}`, kind, orders: numbers }]
          : [];
      },
    ),
    busy: shades(workCenter.busy.map(spanOf), scale),
  }));
}

/** When the order's due day is over, where it is due. */
const dueEnd = (dueDate: string, timeZone: string) =>
  startOfDay(addDays(dueDate, 1), timeZone);

/** A row for every order that has work in the window, the soonest due first. */
export function orderLanes(
  plan: SchedulePlan,
  scale: TimelineScale,
  search = "",
): Lane[] {
  const orders = orderMap(plan);
  const of = groupBy(plan.operations, ({ orderId }) => orderId);
  return plan.orders
    .flatMap((order): Lane[] => {
      const { rows, bars } = barsOf(
        of.get(order.id) ?? [],
        orders,
        scale,
        search,
      );
      if (bars.length === 0 || bars.every(({ faded }) => faded)) return [];
      const end = order.dueDate ? dueEnd(order.dueDate, scale.timeZone) : null;
      return [
        {
          id: order.id,
          order,
          rows,
          bars: bars.map((bar) => ({ ...bar, faded: false })),
          closed: [],
          closures: [],
          busy: [],
          ...(end !== null &&
            end > scale.from &&
            end <= scale.to && {
              due: place({ start: end - 1, end }, scale)?.left,
            }),
        },
      ];
    })
    .sort(
      (a, b) =>
        Number(!a.order?.dueDate) - Number(!b.order?.dueDate) ||
        (a.order?.dueDate ?? "").localeCompare(b.order?.dueDate ?? "") ||
        (a.order?.number ?? "").localeCompare(b.order?.number ?? "", "en", {
          numeric: true,
        }),
    );
}

/** Open operations the plan found no place for. */
export const unplaced = (plan: SchedulePlan) =>
  plan.operations.filter(
    ({ start, status }) =>
      !start && status !== "done" && status !== "cancelled",
  );

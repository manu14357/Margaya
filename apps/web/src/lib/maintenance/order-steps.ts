import {
  type ColumnLike,
  columnGroupOf,
  getCompletedColumn,
  getEntryColumn,
  withoutTriage,
} from "@/lib/column-groups";

// An order's status follows its task's column. The order page moves the
// task between columns: these are the moves it offers for each status, to
// the first column (by board position) of the group each step means.

export type OrderStatusValue =
  | "open"
  | "assigned"
  | "in_progress"
  | "completed"
  | "cancelled";

export type OrderStep = "start" | "complete" | "cancel" | "reopen";

export type OrderStepMove<T extends ColumnLike> = {
  step: OrderStep;
  column: T;
};

function byPosition<T extends ColumnLike>(columns: readonly T[]): T[] {
  return [...columns].sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
}

function firstOf<T extends ColumnLike>(
  columns: readonly T[],
  group: string,
): T | undefined {
  return byPosition(columns).find((column) => columnGroupOf(column) === group);
}

/** The step buttons for an order in this status, primary first. */
export function orderStepMoves<T extends ColumnLike>(
  status: OrderStatusValue,
  allColumns: readonly T[],
): OrderStepMove<T>[] {
  const columns = withoutTriage(allColumns);
  const moves: OrderStepMove<T>[] = [];
  const push = (step: OrderStep, column: T | undefined) => {
    if (column) moves.push({ step, column });
  };
  if (status === "completed" || status === "cancelled") {
    push("reopen", getEntryColumn(columns));
    return moves;
  }
  if (status !== "in_progress") push("start", firstOf(columns, "started"));
  push("complete", getCompletedColumn(columns));
  push("cancel", firstOf(columns, "cancelled"));
  return moves;
}

/** Where the order stands: 0 waiting, 1 in progress, 2 done (or cancelled). */
export function orderStepIndex(status: OrderStatusValue): number {
  if (status === "in_progress") return 1;
  if (status === "completed" || status === "cancelled") return 2;
  return 0;
}

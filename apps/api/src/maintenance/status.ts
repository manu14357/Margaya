import type { TaskGroup } from "../task/scope";
import type { OrderStatus } from "./types";

// Pure rules of the order lifecycle. The task is the record of truth: its
// column group decides the status, so boards, automations and approvals keep
// working. Margaya differs from a plain status field in two ways: an order
// with impact "down" holds its work centers down from the moment it is
// raised (not only once work starts), and a closed order keeps only its
// actual times and actual failure mode editable.

/** The order status a task's group and assignee give. */
export function orderStatusOf(
  group: TaskGroup,
  hasAssignee: boolean,
): OrderStatus {
  switch (group) {
    case "completed":
      return "completed";
    case "cancelled":
      return "cancelled";
    case "started":
      return "in_progress";
    default:
      return hasAssignee ? "assigned" : "open";
  }
}

export function isClosedStatus(status: OrderStatus): boolean {
  return status === "completed" || status === "cancelled";
}

export type ActualStamps = {
  actualStart: Date | null;
  actualEnd: Date | null;
};

/**
 * The actual window after a status change: the first move to in progress
 * stamps the start; completion stamps the end (and a start, from when the
 * order was raised, when nobody started it, so repair time is not lost);
 * leaving completed for an open status clears the end, because the machine
 * is being worked on again. Cancelling stamps nothing.
 */
export function stampActuals(
  current: ActualStamps,
  from: OrderStatus,
  to: OrderStatus,
  now: Date,
  raisedAt: Date,
): ActualStamps {
  let { actualStart, actualEnd } = current;
  if (to === "in_progress" && !actualStart) actualStart = now;
  if (to === "completed") {
    if (!actualStart) actualStart = raisedAt < now ? raisedAt : now;
    if (!actualEnd) actualEnd = now;
  }
  if (from === "completed" && !isClosedStatus(to)) actualEnd = null;
  if (actualStart && actualEnd && actualEnd < actualStart) {
    actualStart = actualEnd;
  }
  return { actualStart, actualEnd };
}

export type OrderAction = "edit" | "edit_actuals" | "delete";

/** What a caller with these rights may do to an order in this status. */
export function allowedOrderActions(
  status: OrderStatus,
  rights: { update: boolean; delete: boolean },
): OrderAction[] {
  const actions: OrderAction[] = [];
  if (rights.update) {
    if (!isClosedStatus(status)) actions.push("edit");
    actions.push("edit_actuals");
  }
  if (rights.delete) actions.push("delete");
  return actions;
}

/** Fields a closed order still accepts. */
export const ACTUAL_FIELDS = [
  "actualStart",
  "actualEnd",
  "actualFailureModeId",
] as const;

/**
 * The fields of an update that a closed order refuses; empty when the
 * update only touches actuals.
 */
export function lockedFieldsIn(update: Record<string, unknown>): string[] {
  return Object.keys(update).filter(
    (key) =>
      update[key] !== undefined &&
      !(ACTUAL_FIELDS as readonly string[]).includes(key),
  );
}

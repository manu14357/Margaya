import type {
  WorkOrderOperationStatus,
  WorkOrderPriority,
  WorkOrderStatus,
} from "../database/schema";
import { allowedActions, defineStatusMachine } from "../utils/posting";

// The one status machine of work orders. The page shows the actions it
// allows; every writer, the floor included, goes through it.
//
//   draft → released → in_progress → completed → closed
//   paused from released or in_progress, and back to where it was
//   cancelled from anything that is not finished
//
// Closed and cancelled are final: their cost is settled. A copy starts anew.

export const workOrderMachine = defineStatusMachine({
  name: "work_order",
  states: [
    "draft",
    "released",
    "in_progress",
    "paused",
    "completed",
    "closed",
    "cancelled",
  ] as const satisfies readonly WorkOrderStatus[],
  groups: {
    /** On the floor: material, time and pieces can be recorded. */
    running: ["released", "in_progress"],
    open: ["draft", "released", "in_progress", "paused"],
    finished: ["completed", "closed", "cancelled"],
  },
  actions: {
    release: {
      from: ["draft"],
      to: "released",
      permission: { work_order: ["release"] },
    },
    // The first timer or the first pieces do this; there is no button.
    start: {
      from: ["released"],
      to: "in_progress",
      permission: { work_order: ["report"] },
    },
    pause: {
      from: ["released", "in_progress"],
      to: "paused",
      permission: { work_order: ["update"] },
    },
    // Goes back to what it was before the pause (resumeStatus).
    resume: {
      from: ["paused"],
      to: "in_progress",
      permission: { work_order: ["update"] },
    },
    complete: {
      from: ["released", "in_progress"],
      to: "completed",
      permission: { work_order: ["complete"] },
    },
    reopen: {
      from: ["completed"],
      to: "in_progress",
      permission: { work_order: ["complete"] },
    },
    close: {
      from: ["completed"],
      to: "closed",
      permission: { work_order: ["close"] },
    },
    cancel: {
      from: ["draft", "released", "in_progress", "paused"],
      to: "cancelled",
      permission: { work_order: ["cancel"] },
    },
  },
});

export type WorkOrderAction = keyof typeof workOrderMachine.actions;

/** What resuming a paused order brings back. */
export function resumeStatus(order: {
  pausedFrom: "released" | "in_progress" | null;
}): "released" | "in_progress" {
  return order.pausedFrom ?? "released";
}

/** The action that leads from one status to another; null when none does. */
export function actionBetween(
  order: {
    status: WorkOrderStatus;
    pausedFrom: "released" | "in_progress" | null;
  },
  to: WorkOrderStatus,
): WorkOrderAction | null {
  if (order.status === "paused" && (to === "released" || to === "in_progress"))
    return to === resumeStatus(order) ? "resume" : null;
  for (const name of workOrderMachine.actionNames) {
    const action = workOrderMachine.actions[name];
    if (
      name !== "resume" &&
      action.to === to &&
      (action.from as readonly string[]).includes(order.status)
    ) {
      return name;
    }
  }
  return null;
}

export const isRunning = (status: WorkOrderStatus) =>
  status === "released" || status === "in_progress";

/** Draft or still to be made: its facts can change. */
export const isOpenOrder = (status: WorkOrderStatus) =>
  isRunning(status) || status === "draft" || status === "paused";

/** Nothing happened at the operation yet: it can change or go. */
export function isUntouched(operation: {
  status: WorkOrderOperationStatus;
  startedAt: Date | null;
  goodQuantity: string;
  scrappedQuantity: string;
  reworkedQuantity: string;
}): boolean {
  return (
    (operation.status === "waiting" || operation.status === "ready") &&
    operation.startedAt === null &&
    [
      operation.goodQuantity,
      operation.scrappedQuantity,
      operation.reworkedQuantity,
    ].every((quantity) => Number(quantity) === 0)
  );
}

/** The task's priority for each priority of an order. */
export const TASK_PRIORITY: Record<WorkOrderPriority, string> = {
  low: "low",
  normal: "medium",
  high: "high",
  urgent: "urgent",
};

/** Who waits for whom; `parallel` runs alongside the one before it. */
export function routingDependencies(
  operations: readonly { id: string; parallel: boolean }[],
): { operationId: string; dependsOnId: string }[] {
  const links: { operationId: string; dependsOnId: string }[] = [];
  let before: string[] = [];
  let group: string[] = [];
  for (const operation of operations) {
    if (!operation.parallel || group.length === 0) {
      before = group;
      group = [];
    }
    for (const dependsOnId of before) {
      links.push({ operationId: operation.id, dependsOnId });
    }
    group.push(operation.id);
  }
  return links;
}

/**
 * The status of each operation that has not started: ready once everything
 * before it is done or cancelled, waiting otherwise. Only the ones that
 * change come back.
 */
export function readinessChanges(
  operations: readonly { id: string; status: WorkOrderOperationStatus }[],
  links: readonly { operationId: string; dependsOnId: string }[],
  released: boolean,
): Map<string, "waiting" | "ready"> {
  const over = new Set(
    operations
      .filter(({ status }) => status === "done" || status === "cancelled")
      .map(({ id }) => id),
  );
  const blocked = new Set(
    links
      .filter((link) => !over.has(link.dependsOnId))
      .map((link) => link.operationId),
  );
  const changes = new Map<string, "waiting" | "ready">();
  for (const { id, status } of operations) {
    if (status !== "waiting" && status !== "ready") continue;
    const next = released && !blocked.has(id) ? "ready" : "waiting";
    if (next !== status) changes.set(id, next);
  }
  return changes;
}

/** Whether these links hold a loop, which would never let anyone start. */
export function hasDependencyLoop(
  links: readonly { operationId: string; dependsOnId: string }[],
): boolean {
  const next = new Map<string, string[]>();
  for (const { operationId, dependsOnId } of links) {
    next.set(operationId, [...(next.get(operationId) ?? []), dependsOnId]);
  }
  const state = new Map<string, "open" | "done">();
  const visit = (id: string): boolean => {
    if (state.get(id) === "done") return false;
    if (state.get(id) === "open") return true;
    state.set(id, "open");
    const loop = (next.get(id) ?? []).some(visit);
    state.set(id, "done");
    return loop;
  };
  return [...next.keys()].some(visit);
}

const OPEN: readonly WorkOrderStatus[] = workOrderMachine.groups?.open ?? [];
const ON_FLOOR: readonly WorkOrderStatus[] = [
  "released",
  "in_progress",
  "paused",
];

/** What can be done to an order besides moving its status. */
const ORDER_EDITS = {
  /** Its facts, quantities and operations. */
  update: { in: OPEN, permission: { work_order: ["update"] } },
  copy_method: { in: ["draft"], permission: { work_order: ["update"] } },
  delete: { in: ["draft"], permission: { work_order: ["update"] } },
  /** Pieces that have to be done again. */
  send_back: { in: ON_FLOOR, permission: { work_order: ["update"] } },
  /** Work of the past days that nobody recorded. */
  enter_earlier_work: {
    in: ON_FLOOR,
    permission: { work_order: ["supervise"] },
  },
  /** An order for a part this one needs. */
  create_child: { in: OPEN, permission: { work_order: ["create"] } },
  duplicate: {
    in: workOrderMachine.states,
    permission: { work_order: ["create"] },
  },
} as const satisfies Record<
  string,
  { in: readonly WorkOrderStatus[]; permission: Record<string, string[]> }
>;
export type OrderEdit = keyof typeof ORDER_EDITS;

export function editAllowed(edit: OrderEdit, status: WorkOrderStatus): boolean {
  return (ORDER_EDITS[edit].in as readonly string[]).includes(status);
}

/** Everything the caller may do now. The page shows these and no others. */
export function orderActions(
  order: {
    status: WorkOrderStatus;
    pausedFrom: "released" | "in_progress" | null;
  },
  can: (permission: Record<string, string[]>) => boolean,
): string[] {
  const moves = allowedActions(workOrderMachine, order.status, can).filter(
    (action) => action !== "start",
  );
  const edits = (Object.keys(ORDER_EDITS) as OrderEdit[]).filter(
    (edit) =>
      editAllowed(edit, order.status) &&
      can(ORDER_EDITS[edit].permission as Record<string, string[]>),
  );
  return [...moves, ...edits];
}

/**
 * Which operations run alongside the one before, when the links say nothing
 * more than that; null when somebody linked them by hand.
 */
export function parallelFlags(
  operations: readonly { id: string }[],
  links: readonly { operationId: string; dependsOnId: string }[],
): Map<string, boolean> | null {
  const before = (id: string) =>
    links
      .filter((link) => link.operationId === id)
      .map((link) => link.dependsOnId)
      .sort()
      .join();
  const flags = operations.map((operation, index) => {
    const previous = operations[index - 1];
    return {
      id: operation.id,
      parallel: !!previous && before(previous.id) === before(operation.id),
    };
  });
  const key = (link: { operationId: string; dependsOnId: string }) =>
    `${link.operationId} ${link.dependsOnId}`;
  const usual = new Set(routingDependencies(flags).map(key));
  return usual.size === links.length &&
    links.every((link) => usual.has(key(link)))
    ? new Map(flags.map(({ id, parallel }) => [id, parallel]))
    : null;
}

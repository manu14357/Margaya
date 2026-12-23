import {
  addDecimal,
  compareDecimal,
  divideDecimal,
  multiplyDecimal,
  roundDecimal,
} from "@margaya/apps";
import type {
  PurchaseOrderStatus,
  WithinToleranceMode,
} from "../database/schema";
import { defineStatusMachine, type PostingProblem } from "../utils/posting";

// Pure rules of a purchase order: its status machine, the status its line
// counters give, how much may still arrive, and what each state allows.

export type ReceivedLine = {
  quantity: string;
  receivedQuantity: string;
  shortClosedAt: Date | null;
};

/** Released and not closed: the statuses the line counters decide. */
export const OPEN_STATUSES = [
  "released",
  "partially_received",
  "received",
] as const satisfies readonly PurchaseOrderStatus[];

export function isOpenStatus(status: PurchaseOrderStatus): boolean {
  return (OPEN_STATUSES as readonly string[]).includes(status);
}

export const orderMachine = defineStatusMachine({
  name: "purchase_order",
  states: [
    "draft",
    "in_approval",
    "released",
    "partially_received",
    "received",
    "closed",
    "cancelled",
  ],
  groups: { open: [...OPEN_STATUSES], done: ["closed", "cancelled"] },
  actions: {
    // A draft, or a released order whose change is finished.
    release: {
      from: ["draft", ...OPEN_STATUSES],
      to: "released",
      permission: { purchase_order: ["release"] },
    },
    // Takes the approval request back.
    withdraw: {
      from: ["in_approval"],
      to: "draft",
      permission: { purchase_order: ["release"] },
    },
    amend: {
      from: [...OPEN_STATUSES],
      to: "released",
      permission: { purchase_order: ["release"] },
    },
    discard_amendment: {
      from: [...OPEN_STATUSES],
      to: "released",
      permission: { purchase_order: ["release"] },
    },
    receive: {
      from: [...OPEN_STATUSES],
      to: "partially_received",
      permission: { purchase_order: ["receive"] },
    },
    send: {
      from: [...OPEN_STATUSES],
      to: "released",
      permission: { purchase_order: ["release"] },
    },
    confirm: {
      from: [...OPEN_STATUSES],
      to: "released",
      permission: { purchase_order: ["update"] },
    },
    // A promised date alone needs no new revision.
    set_promised: {
      from: ["released", "partially_received"],
      to: "released",
      permission: { purchase_order: ["update"] },
    },
    short_close: {
      from: [...OPEN_STATUSES],
      to: "received",
      permission: { purchase_order: ["close"] },
    },
    close: {
      from: [...OPEN_STATUSES],
      to: "closed",
      permission: { purchase_order: ["close"] },
    },
    cancel: {
      from: ["draft", "released"],
      to: "cancelled",
      permission: { purchase_order: ["close"] },
    },
    reopen: {
      from: ["closed", "cancelled"],
      to: "draft",
      permission: { purchase_order: ["close"] },
    },
    edit: {
      from: ["draft", ...OPEN_STATUSES],
      to: "draft",
      permission: { purchase_order: ["update"] },
    },
    delete: {
      from: ["draft"],
      to: "draft",
      permission: { purchase_order: ["delete"] },
    },
  },
});
export type OrderAction = keyof typeof orderMachine.actions;

type OrderState = {
  status: PurchaseOrderStatus;
  amending: boolean;
  revision: number;
};

const nothingReceived = (lines: readonly ReceivedLine[]) =>
  lines.every((line) => compareDecimal(line.receivedQuantity, "0") === 0);

export function isLineComplete(line: ReceivedLine): boolean {
  return (
    line.shortClosedAt !== null ||
    compareDecimal(line.receivedQuantity, line.quantity) >= 0
  );
}

/** What is still to come, in the line's unit; never below zero. */
export function outstandingQuantity(line: ReceivedLine): string {
  if (isLineComplete(line)) return "0";
  return addDecimal(line.quantity, `-${roundDecimal(line.receivedQuantity)}`);
}

/** A released order's status, from its lines alone. */
export function receivingStatus(
  lines: readonly ReceivedLine[],
): (typeof OPEN_STATUSES)[number] {
  if (lines.length > 0 && lines.every(isLineComplete)) return "received";
  return nothingReceived(lines) ? "released" : "partially_received";
}

/**
 * Whether the order's state allows `action`, beyond the machine: a change in
 * progress holds everything but finishing or dropping it.
 */
export function stateAllows(
  action: OrderAction,
  order: OrderState,
  lines: readonly ReceivedLine[],
): boolean {
  const from = orderMachine.actions[action].from as readonly string[];
  if (!from.includes(order.status)) return false;
  const open = isOpenStatus(order.status);
  switch (action) {
    case "release":
    case "edit":
      return !open || order.amending;
    case "discard_amendment":
      return order.amending;
    case "receive":
      return !order.amending && lines.some((line) => !isLineComplete(line));
    case "short_close":
      return !order.amending;
    case "amend":
    case "send":
    case "confirm":
    case "set_promised":
    case "close":
      return !order.amending;
    case "cancel":
      return !order.amending && nothingReceived(lines);
    case "delete":
      return order.revision === 0;
    default:
      return true;
  }
}

export function allowedOrderActions(
  order: OrderState,
  lines: readonly ReceivedLine[],
  can: (permission: Record<string, string[]>) => boolean,
): OrderAction[] {
  return (orderMachine.actionNames as readonly OrderAction[]).filter(
    (action) =>
      stateAllows(action, order, lines) &&
      can(orderMachine.actions[action].permission as Record<string, string[]>),
  );
}

/**
 * Receiving more than was ordered. Nothing over by default; up to the
 * workspace's tolerance it warns or passes, by setting; above it always
 * blocks. Quantities in the line's purchase unit.
 */
export function overReceiptProblem(input: {
  lineId: string;
  label: string;
  unit: string;
  ordered: string;
  alreadyReceived: string;
  receiving: string;
  tolerancePct: string;
  withinTolerance: WithinToleranceMode;
}): PostingProblem | null {
  const total = addDecimal(input.alreadyReceived, input.receiving);
  if (compareDecimal(total, input.ordered) <= 0) return null;
  const allowedHundredfold = multiplyDecimal(
    input.ordered,
    addDecimal("100", input.tolerancePct),
    12,
  );
  const allowed = divideDecimal(allowedHundredfold, "100");
  // Compared before dividing, so rounding never lets a sliver more through.
  const within =
    compareDecimal(multiplyDecimal(total, "100", 12), allowedHundredfold, 12) <=
    0;
  if (within && input.withinTolerance === "silent") return null;
  const unit = input.unit ? ` ${input.unit}` : "";
  return {
    code: "over_receipt",
    severity: within ? "warn" : "block",
    message: within
      ? `${input.label}: ${total}${unit} would be received and ${roundDecimal(input.ordered)}${unit} was ordered. That is within the allowed ${roundDecimal(input.tolerancePct)}%.`
      : `${input.label}: ${total}${unit} would be received; at most ${allowed}${unit} is allowed.`,
    values: {
      line: input.label,
      total,
      ordered: roundDecimal(input.ordered),
      allowed,
      unit: input.unit,
      tolerance: roundDecimal(input.tolerancePct),
    },
    target: { type: "purchase_order_line", id: input.lineId },
  };
}

/**
 * A quantity in the item's unit, back in the purchase unit. Converting once
 * rounds to 6 places, so this looks for the shortest number that converts
 * to exactly `quantity`: voiding a receipt of 1 box takes back 1 box, never
 * 0.999999.
 */
export function toPurchaseQuantity(quantity: string, factor: string): string {
  for (let scale = 0; scale < 6; scale += 1) {
    const candidate = divideDecimal(quantity, factor, scale);
    if (compareDecimal(multiplyDecimal(candidate, factor), quantity) === 0) {
      return candidate;
    }
  }
  return divideDecimal(quantity, factor);
}
